import { describe, expect, it } from "vitest";
import { deviceName, deviceNote } from "./deviceLabel";

describe("deviceName", () => {
  it("drops a trailing hardware id", () => {
    expect(deviceName("Logitech Webcam C920 (046d:082d)")).toBe(
      "Logitech Webcam C920",
    );
    expect(deviceName("Shure MV7 (0000:0001)")).toBe("Shure MV7");
    expect(deviceName("Shure MV7 (14ED:1012) ")).toBe("Shure MV7");
  });

  it("drops the built-in marker and the system default prefix", () => {
    expect(deviceName("MacBook Pro Microphone (Built-in)")).toBe(
      "MacBook Pro Microphone",
    );
    expect(deviceName("Default - MacBook Pro Microphone (Built-in)")).toBe(
      "MacBook Pro Microphone",
    );
    expect(deviceName("FaceTime HD Camera (Built-in) (05ac:8514)")).toBe(
      "FaceTime HD Camera",
    );
  });

  it("leaves any other parentheses alone", () => {
    expect(deviceName("Speakers (Realtek(R) Audio)")).toBe(
      "Speakers (Realtek(R) Audio)",
    );
    expect(deviceName("Camera (2)")).toBe("Camera (2)");
    expect(deviceName("Hutch’s iPhone 15 Pro Microphone")).toBe(
      "Hutch’s iPhone 15 Pro Microphone",
    );
  });

  it("never comes out empty", () => {
    expect(deviceName("(046d:082d)")).toBe("(046d:082d)");
  });
});

describe("deviceNote", () => {
  it("names what the label says", () => {
    expect(deviceNote("MacBook Pro Microphone", "audioinput")).toBe("Built in");
    expect(deviceNote("Built-in Audio Analog Stereo", "audiooutput")).toBe(
      "Built in",
    );
    expect(deviceNote("AirPods Pro", "audiooutput")).toBe("Bluetooth");
    expect(deviceNote("Headset (Bluetooth)", "audioinput")).toBe("Bluetooth");
    expect(deviceNote("USB Audio Device (0d8c:0014)", "audioinput")).toBe(
      "USB",
    );
    expect(deviceNote("Hutch’s iPhone 15 Pro Camera", "videoinput")).toBe(
      "Continuity",
    );
    expect(deviceNote("Hutch’s iPad Microphone", "audioinput")).toBe(
      "Continuity",
    );
  });

  it("calls a virtual device by its kind", () => {
    expect(deviceNote("OBS Virtual Camera", "videoinput")).toBe(
      "Virtual camera",
    );
    expect(deviceNote("OBSBOT Virtual Camera", "videoinput")).toBe(
      "Virtual camera",
    );
    expect(deviceNote("Virtual Cable Output", "audioinput")).toBe(
      "Virtual device",
    );
  });

  it("puts the system default first", () => {
    expect(
      deviceNote("Default - MacBook Pro Microphone (Built-in)", "audioinput"),
    ).toBe("System default");
    expect(deviceNote("Default - AirPods Pro", "audiooutput")).toBe(
      "System default",
    );
  });

  it("says nothing when the label says nothing", () => {
    expect(deviceNote("Shure MV7", "audioinput")).toBeNull();
    expect(deviceNote("Studio Display Speakers", "audiooutput")).toBeNull();
    expect(deviceNote("FaceTime HD Camera", "videoinput")).toBeNull();
    expect(deviceNote("fake_device_0", "videoinput")).toBeNull();
    expect(deviceNote("", "audioinput")).toBeNull();
    // A word that only contains one of the markers is not one.
    expect(deviceNote("Busboy Mic", "audioinput")).toBeNull();
    expect(deviceNote("Defaultish - Mic", "audioinput")).toBeNull();
  });
});
