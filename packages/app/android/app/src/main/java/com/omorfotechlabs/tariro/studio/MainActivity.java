package com.omorfotechlabs.tariro.studio;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugin: boards on a USB-OTG cable or classic Bluetooth (HC-05).
        registerPlugin(TariroSerialPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
