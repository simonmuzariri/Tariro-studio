package com.omorfotechlabs.tariro.studio;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.hoho.android.usbserial.driver.CdcAcmSerialDriver;
import com.hoho.android.usbserial.driver.Ch34xSerialDriver;
import com.hoho.android.usbserial.driver.ProbeTable;
import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;
import com.hoho.android.usbserial.util.SerialInputOutputManager;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Serial links to a board for Tariro Studio on Android: a USB-OTG cable (CH340/CH341, CH9102/CH343,
 * CP210x, FTDI, Prolific and CDC chips, through usb-serial-for-android) or classic Bluetooth (an HC-05 module, the serial
 * port profile). One link at a time; what the board sends arrives as "data" events (base64).
 * Bluetooth LE (HM-10, ESP32) goes through the bluetooth-le plugin instead.
 */
@CapacitorPlugin(
    name = "TariroSerial",
    permissions = {
        @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT })
    }
)
public class TariroSerialPlugin extends Plugin {
    private static final String USB_PERMISSION = "com.omorfotechlabs.tariro.studio.USB_PERMISSION";
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    private UsbSerialPort usbPort;
    private UsbDevice usbDevice;
    private BroadcastReceiver usbEvents;
    private SerialInputOutputManager usbIo;
    private BluetoothSocket btSocket;
    private OutputStream btOut;
    private Thread btReader;

    // ───────────────────────── USB ─────────────────────────

    private UsbManager usb() {
        return (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
    }

    /**
     * The library's own table (CH340/CH341, CP210x, FTDI, Prolific, and any standard CDC-ACM
     * board by its interface class), plus the boards Tariro Studio supports whose USB chips do not
     * always describe themselves as standard CDC: the Tariro SMRS's bridge, CH9102/CH343 (WCH's
     * CDC chips), the ESP32-S3's own USB, the Raspberry Pi Pico, and Arduino boards.
     */
    private static UsbSerialProber prober() {
        ProbeTable table = UsbSerialProber.getDefaultProbeTable();
        table.addProduct(0x0843, 0x5740, CdcAcmSerialDriver.class); // Tariro SMRS ("FIREPHX USB SER")
        table.addProduct(0x1a86, 0x55d4, CdcAcmSerialDriver.class); // CH9102
        table.addProduct(0x1a86, 0x55d3, CdcAcmSerialDriver.class); // CH343
        table.addProduct(0x1a86, 0x7522, Ch34xSerialDriver.class); // CH340 (some clones)
        table.addProduct(0x303a, 0x1001, CdcAcmSerialDriver.class); // ESP32-S3 USB serial/JTAG
        table.addProduct(0x2e8a, 0x0005, CdcAcmSerialDriver.class); // Raspberry Pi Pico (MicroPython)
        table.addProduct(0x2e8a, 0x000a, CdcAcmSerialDriver.class); // Raspberry Pi Pico (Arduino core)
        for (int pid : new int[] { 0x0043, 0x0001, 0x0243, 0x0042, 0x0010, 0x0036, 0x8036, 0x8037 }) table.addProduct(0x2341, pid, CdcAcmSerialDriver.class);
        for (int pid : new int[] { 0x0043, 0x0042 }) table.addProduct(0x2a03, pid, CdcAcmSerialDriver.class);
        return new UsbSerialProber(table);
    }

    /** Plugging a board in or out: tell the page (its list of boards), and close a link that went. */
    @Override
    public void load() {
        usbEvents = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                UsbDevice dev = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                JSObject o = new JSObject();
                if (dev != null) {
                    o.put("id", dev.getDeviceId());
                    o.put("vendorId", dev.getVendorId());
                    o.put("productId", dev.getProductId());
                }
                if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(intent.getAction())) {
                    notifyListeners("attached", o);
                } else {
                    notifyListeners("detached", o);
                    if (dev != null && usbDevice != null && dev.getDeviceId() == usbDevice.getDeviceId()) {
                        closeAll();
                        lost("The USB cable was unplugged.");
                    }
                }
            }
        };
        IntentFilter f = new IntentFilter();
        f.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        f.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
        // The system sends these: the receiver must be exported to get them.
        ContextCompat.registerReceiver(getContext(), usbEvents, f, ContextCompat.RECEIVER_EXPORTED);
    }

    @PluginMethod
    public void listUsb(PluginCall call) {
        JSArray list = new JSArray();
        for (UsbSerialDriver d : prober().findAllDrivers(usb())) {
            UsbDevice dev = d.getDevice();
            JSObject o = new JSObject();
            o.put("id", dev.getDeviceId());
            o.put("name", dev.getProductName() != null ? dev.getProductName() : dev.getDeviceName());
            o.put("vendorId", dev.getVendorId());
            o.put("productId", dev.getProductId());
            o.put("chip", d.getClass().getSimpleName().replace("SerialDriver", ""));
            list.put(o);
        }
        JSObject r = new JSObject();
        r.put("devices", list);
        call.resolve(r);
    }

    @PluginMethod
    public void openUsb(PluginCall call) {
        int id = call.getInt("id", -1);
        int baud = call.getInt("baud", 9600);
        UsbSerialDriver driver = null;
        for (UsbSerialDriver d : prober().findAllDrivers(usb()))
            if (d.getDevice().getDeviceId() == id) driver = d;
        if (driver == null) {
            call.reject("The board is no longer plugged in.");
            return;
        }
        UsbDevice dev = driver.getDevice();
        if (!usb().hasPermission(dev)) {
            final UsbSerialDriver chosen = driver;
            BroadcastReceiver receiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    context.unregisterReceiver(this);
                    if (intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)) openUsbPort(call, chosen, baud);
                    else call.reject("Permission to use the USB board was not given.");
                }
            };
            ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(USB_PERMISSION), ContextCompat.RECEIVER_NOT_EXPORTED);
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
            Intent intent = new Intent(USB_PERMISSION).setPackage(getContext().getPackageName());
            usb().requestPermission(dev, PendingIntent.getBroadcast(getContext(), 0, intent, flags));
            return;
        }
        openUsbPort(call, driver, baud);
    }

    private void openUsbPort(PluginCall call, UsbSerialDriver driver, int baud) {
        closeAll();
        UsbDeviceConnection conn = usb().openDevice(driver.getDevice());
        if (conn == null) {
            call.reject("The USB board could not be opened.");
            return;
        }
        try {
            usbPort = driver.getPorts().get(0);
            usbPort.open(conn);
            usbPort.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE);
            // As a computer's serial port does when it opens: DTR and RTS on. CDC boards (the
            // ESP32-S3's own USB, the Pico, Leonardo-type boards) send nothing until DTR is on.
            try {
                usbPort.setDTR(true);
                usbPort.setRTS(true);
            } catch (IOException | UnsupportedOperationException ignored) {
                // Some chips have no control lines.
            }
            usbDevice = driver.getDevice();
            usbIo = new SerialInputOutputManager(usbPort, new SerialInputOutputManager.Listener() {
                @Override
                public void onNewData(byte[] data) {
                    emit(data, data.length);
                }

                @Override
                public void onRunError(Exception e) {
                    lost("The USB cable was unplugged.");
                }
            });
            usbIo.start();
            call.resolve();
        } catch (IOException e) {
            closeAll();
            call.reject("The USB board could not be opened: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setBaud(PluginCall call) {
        try {
            if (usbPort != null) usbPort.setParameters(call.getInt("baud", 9600), 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE);
            call.resolve();
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    /** DTR and RTS: low then high resets an Arduino-type board, so its bootloader runs. */
    @PluginMethod
    public void setDtrRts(PluginCall call) {
        try {
            if (usbPort != null) {
                usbPort.setDTR(call.getBoolean("dtr", false));
                usbPort.setRTS(call.getBoolean("rts", false));
            }
            call.resolve();
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    // ───────────────────────── classic Bluetooth (HC-05) ─────────────────────────

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m != null ? m.getAdapter() : null;
    }

    private boolean needsBluetoothPermission(PluginCall call, String callback) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bluetooth") != PermissionState.GRANTED) {
            requestPermissionForAlias("bluetooth", call, callback);
            return true;
        }
        return false;
    }

    @PluginMethod
    public void listPaired(PluginCall call) {
        if (needsBluetoothPermission(call, "listPairedAfterPermission")) return;
        listPairedNow(call);
    }

    @PermissionCallback
    private void listPairedAfterPermission(PluginCall call) {
        if (getPermissionState("bluetooth") == PermissionState.GRANTED) listPairedNow(call);
        else call.reject("Permission to use Bluetooth was not given.");
    }

    @SuppressLint("MissingPermission")
    private void listPairedNow(PluginCall call) {
        BluetoothAdapter a = adapter();
        if (a == null || !a.isEnabled()) {
            call.reject("Bluetooth is off. Switch it on, and pair the board's module (HC-05: PIN 1234) in Settings first.");
            return;
        }
        JSArray list = new JSArray();
        Set<BluetoothDevice> bonded = a.getBondedDevices();
        for (BluetoothDevice d : bonded) {
            JSObject o = new JSObject();
            o.put("address", d.getAddress());
            o.put("name", d.getName() != null ? d.getName() : d.getAddress());
            list.put(o);
        }
        JSObject r = new JSObject();
        r.put("devices", list);
        call.resolve(r);
    }

    @PluginMethod
    public void openBluetooth(PluginCall call) {
        if (needsBluetoothPermission(call, "openBluetoothAfterPermission")) return;
        openBluetoothNow(call);
    }

    @PermissionCallback
    private void openBluetoothAfterPermission(PluginCall call) {
        if (getPermissionState("bluetooth") == PermissionState.GRANTED) openBluetoothNow(call);
        else call.reject("Permission to use Bluetooth was not given.");
    }

    @SuppressLint("MissingPermission")
    private void openBluetoothNow(PluginCall call) {
        BluetoothAdapter a = adapter();
        String address = call.getString("address", "");
        if (a == null || !a.isEnabled()) {
            call.reject("Bluetooth is off.");
            return;
        }
        closeAll();
        new Thread(() -> {
            try {
                BluetoothDevice dev = a.getRemoteDevice(address);
                BluetoothSocket s = dev.createRfcommSocketToServiceRecord(SPP);
                a.cancelDiscovery();
                s.connect();
                btSocket = s;
                btOut = s.getOutputStream();
                InputStream in = s.getInputStream();
                btReader = new Thread(() -> {
                    byte[] buf = new byte[256];
                    try {
                        for (int n; (n = in.read(buf)) > 0; ) emit(buf, n);
                    } catch (IOException e) {
                        lost("The Bluetooth link was lost.");
                    }
                });
                btReader.start();
                call.resolve();
            } catch (IOException | IllegalArgumentException e) {
                closeAll();
                call.reject("The Bluetooth module did not connect. Is the board on, and the module paired?");
            }
        }).start();
    }

    // ───────────────────────── both ─────────────────────────

    @PluginMethod
    public void write(PluginCall call) {
        byte[] data = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
        try {
            if (usbPort != null) usbPort.write(data, 2000);
            else if (btOut != null) btOut.write(data);
            else {
                call.reject("No board is connected.");
                return;
            }
            call.resolve();
        } catch (IOException e) {
            call.reject("Sending to the board failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void close(PluginCall call) {
        closeAll();
        call.resolve();
    }

    private void emit(byte[] data, int n) {
        JSObject o = new JSObject();
        o.put("data", Base64.encodeToString(data, 0, n, Base64.NO_WRAP));
        notifyListeners("data", o);
    }

    private void lost(String message) {
        JSObject o = new JSObject();
        o.put("message", message);
        notifyListeners("closed", o);
    }

    private void closeAll() {
        try {
            if (usbIo != null) usbIo.stop();
            if (usbPort != null) usbPort.close();
        } catch (IOException ignored) {
        }
        usbIo = null;
        usbPort = null;
        usbDevice = null;
        try {
            if (btSocket != null) btSocket.close();
        } catch (IOException ignored) {
        }
        btSocket = null;
        btOut = null;
        btReader = null;
    }

    @Override
    protected void handleOnDestroy() {
        closeAll();
        if (usbEvents != null) {
            try {
                getContext().unregisterReceiver(usbEvents);
            } catch (IllegalArgumentException ignored) {
            }
            usbEvents = null;
        }
    }
}
