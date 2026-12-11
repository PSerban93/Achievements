import Foundation
import GameController
import Darwin

// Keep a single background reader. The Electron renderer continues using its
// existing Gamepad API for main-window navigation; this helper feeds the overlay.
GCController.shouldMonitorBackgroundEvents = true
var keys: [ObjectIdentifier: String] = [:]
var packet: UInt32 = 0
func pressed(_ value: GCControllerButtonInput?) -> Bool { value?.isPressed == true }
func snapshot(_ controller: GCController) -> [String: Any]? {
    guard let pad = controller.extendedGamepad else { return nil }
    let identity = ObjectIdentifier(controller)
    if keys[identity] == nil { keys[identity] = UUID().uuidString }
    var buttons = 0
    let pairs: [(GCControllerButtonInput?, Int)] = [
        (pad.dpad.up, 1), (pad.dpad.down, 2), (pad.dpad.left, 4), (pad.dpad.right, 8),
        (pad.buttonMenu, 16), (pad.buttonOptions, 32), (pad.leftThumbstickButton, 64),
        (pad.rightThumbstickButton, 128), (pad.leftShoulder, 256), (pad.rightShoulder, 512),
        (pad.buttonA, 4096), (pad.buttonB, 8192), (pad.buttonX, 16384), (pad.buttonY, 32768)]
    for (button, mask) in pairs where pressed(button) { buttons |= mask }
    var touch: GCControllerButtonInput? = nil
    if let sony = pad as? GCDualSenseGamepad { touch = sony.touchpadButton }
    else if let sony = pad as? GCDualShockGamepad { touch = sony.touchpadButton }
    func axis(_ value: Float) -> Int { Int(max(-1, min(1, value)) * 32767) }
    return ["deviceKey": "gamecontroller:" + keys[identity]!, "packetNumber": packet,
        "buttons": buttons, "systemButtons": pressed(pad.buttonHome) ? 1 : 0,
        "leftTrigger": Int(pad.leftTrigger.value * 255), "rightTrigger": Int(pad.rightTrigger.value * 255),
        "leftStickX": axis(pad.leftThumbstick.xAxis.value), "leftStickY": axis(pad.leftThumbstick.yAxis.value),
        "rightStickX": axis(pad.rightThumbstick.xAxis.value), "rightStickY": axis(pad.rightThumbstick.yAxis.value),
        "touchpadAvailable": touch != nil, "touchpadPressed": pressed(touch),
        "name": controller.vendorName ?? "Game Controller"]
}
let timer = Timer.scheduledTimer(withTimeInterval: 0.008, repeats: true) { _ in
    packet &+= 1
    let controllers = GCController.controllers()
    let connected = Set(controllers.map { ObjectIdentifier($0) })
    keys = keys.filter { connected.contains($0.key) }
    let rows = controllers.prefix(4).compactMap { snapshot($0) }
    if let data = try? JSONSerialization.data(withJSONObject: ["type": "controllers", "states": rows]) {
        FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10]))
    }
}
// EOF releases the helper when Electron exits, including abnormal shutdown.
DispatchQueue.global().async { while readLine() != nil {} ; exit(0) }
RunLoop.main.run()
