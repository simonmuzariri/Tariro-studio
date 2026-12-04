// Test stand-in for the Firmata library example (the real one ships with the library). It has the
// two places the Tariro live firmware changes: the sysex switch and the firmware's name.
#include <Firmata.h>
void sysexCallback(byte command, byte argc, byte *argv)
{
  switch (command) {
    case SAMPLING_INTERVAL:
      break;
  }
}
void setup() {
  Firmata.setFirmwareVersion(FIRMATA_FIRMWARE_MAJOR_VERSION, FIRMATA_FIRMWARE_MINOR_VERSION);
}
void loop() {}
