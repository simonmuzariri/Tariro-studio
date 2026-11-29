/**
 * Links from the phone to a board: a USB-OTG cable or classic Bluetooth (HC-05), through the app's
 * own TariroSerial plugin (android/…/TariroSerialPlugin.java), and Bluetooth LE (HM-10, or an ESP32
 * running the Tariro Bluetooth set-up) through the bluetooth-le plugin. Each is a `SerialLink` plus
 * what it has received, for the uploaders in @tariro-studio/core.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { BleClient, numbersToDataView } from '@capacitor-community/bluetooth-le';
import { Received, type SerialLink } from '@tariro-studio/core';

interface TariroSerial {
  listUsb(): Promise<{ devices: Array<{ id: number; name: string; vendorId: number; productId: number; chip: string }> }>;
  openUsb(o: { id: number; baud: number }): Promise<void>;
  setBaud(o: { baud: number }): Promise<void>;
  setDtrRts(o: { dtr: boolean; rts: boolean }): Promise<void>;
  listPaired(): Promise<{ devices: Array<{ address: string; name: string }> }>;
  openBluetooth(o: { address: string }): Promise<void>;
  write(o: { data: string }): Promise<void>;
  close(): Promise<void>;
  addListener(event: 'data', cb: (e: { data: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'closed', cb: (e: { message: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'attached' | 'detached', cb: (e: { id?: number; vendorId?: number; productId?: number }) => void): Promise<PluginListenerHandle>;
}
const TariroSerial = registerPlugin<TariroSerial>('TariroSerial');

/** Links work in the Android app (not in a browser). */
export const linksAvailable = (): boolean => Capacitor.isNativePlatform();

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const toBase64 = (b: Uint8Array) => btoa(Array.from(b, (c) => String.fromCharCode(c)).join(''));
const fromBase64 = (s: string) => Array.from(atob(s), (c) => c.charCodeAt(0));

export type LinkKind = 'usb' | 'bluetooth' | 'ble';

export interface BoardLink {
  kind: LinkKind;
  name: string;
  link: SerialLink;
  received: Received;
  /** The largest single write (Bluetooth LE: 20 bytes). */
  maxWrite?: number;
  close(): Promise<void>;
}

export const listUsb = async () => (await TariroSerial.listUsb()).devices;

/** Call `changed` whenever a USB board is plugged in or out (the list of boards to offer changes). */
export async function watchUsb(changed: () => void): Promise<() => void> {
  if (!linksAvailable()) return () => {};
  const a = await TariroSerial.addListener('attached', changed);
  const d = await TariroSerial.addListener('detached', changed);
  return () => {
    void a.remove();
    void d.remove();
  };
}
export const listPaired = async () => (await TariroSerial.listPaired()).devices;

/** The plugin's link (USB or classic Bluetooth): bytes arrive as "data" events. */
async function pluginLink(kind: 'usb' | 'bluetooth', name: string): Promise<BoardLink> {
  const received = new Received();
  const handle = await TariroSerial.addListener('data', (e) => received.push(fromBase64(e.data)));
  const link: SerialLink = {
    write: (bytes) => TariroSerial.write({ data: toBase64(bytes) }),
    close: async () => {
      await handle.remove();
      await TariroSerial.close();
    },
    ...(kind === 'usb'
      ? {
          setBaud: (baud: number) => TariroSerial.setBaud({ baud }),
          // As avrdude resets an Arduino: DTR/RTS on (the line low) for 250 ms, then off.
          reset: async () => {
            await TariroSerial.setDtrRts({ dtr: false, rts: false });
            await sleep(250);
            await TariroSerial.setDtrRts({ dtr: true, rts: true });
            await sleep(50);
          },
        }
      : {}),
  };
  return { kind, name, link, received, close: () => link.close!() };
}

export async function openUsb(id: number, name: string, baud: number): Promise<BoardLink> {
  await TariroSerial.openUsb({ id, baud });
  return pluginLink('usb', name);
}

export async function openBluetooth(address: string, name: string): Promise<BoardLink> {
  await TariroSerial.openBluetooth({ address });
  return pluginLink('bluetooth', name);
}

/** HM-10 (and its clones): one characteristic for both ways. */
const HM10 = { service: '0000ffe0-0000-1000-8000-00805f9b34fb', rx: '0000ffe1-0000-1000-8000-00805f9b34fb', tx: '0000ffe1-0000-1000-8000-00805f9b34fb' };
/** The Nordic UART service (an ESP32 with the Tariro Bluetooth set-up). */
const NUS = { service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', rx: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', tx: '6e400003-b5a3-f393-e0a9-e50e24dcca9e' };

/** Bluetooth LE: the system's device picker, then the HM-10 or Nordic UART service. */
export async function openBle(): Promise<BoardLink> {
  await BleClient.initialize({ androidNeverForLocation: true });
  const device = await BleClient.requestDevice({ services: [HM10.service, NUS.service], optionalServices: [HM10.service, NUS.service] });
  const received = new Received();
  await BleClient.connect(device.deviceId);
  const services = await BleClient.getServices(device.deviceId);
  const uart = services.some((s) => s.uuid.toLowerCase() === NUS.service) ? NUS : HM10;
  await BleClient.startNotifications(device.deviceId, uart.service, uart.tx, (value) => received.push(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)));
  const link: SerialLink = {
    write: async (bytes) => {
      for (let i = 0; i < bytes.length; i += 20) await BleClient.writeWithoutResponse(device.deviceId, uart.service, uart.rx, numbersToDataView([...bytes.slice(i, i + 20)]));
    },
    close: () => BleClient.disconnect(device.deviceId),
  };
  return { kind: 'ble', name: device.name ?? 'Bluetooth LE board', link, received, maxWrite: 20, close: () => link.close!() };
}
