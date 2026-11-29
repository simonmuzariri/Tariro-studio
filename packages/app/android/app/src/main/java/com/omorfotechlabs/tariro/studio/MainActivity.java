package com.omorfotechlabs.tariro.studio;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugin: boards on a USB-OTG cable or classic Bluetooth (HC-05).
        registerPlugin(TariroSerialPlugin.class);
        // Plain HTTP from the native side: the phone-camera link to a computer on the local network.
        registerPlugin(TariroNetPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
