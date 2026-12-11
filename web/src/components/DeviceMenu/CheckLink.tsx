// The link that ends the camera menu and the microphone menu: it closes
// the menu and opens the camera and microphone check
// (components/DeviceCheck), which is what onCheck does.
export function CheckLink({ onCheck }: { onCheck: () => void }) {
  return (
    <div className="device-check-link">
      <button type="button" className="link" onClick={onCheck}>
        Check camera and microphone
      </button>
    </div>
  );
}
