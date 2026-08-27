export function CameraSelector({ devices, deviceId, onSelect }) {
  if (devices.length <= 1) return null;

  return (
    <select
      className="cam-select"
      value={deviceId || ""}
      onChange={e => onSelect(e.target.value)}
      title="Switch camera"
    >
      {devices.map(d => (
        <option key={d.deviceId} value={d.deviceId}>
          {d.label || `Camera ${d.deviceId.slice(0, 6)}`}
        </option>
      ))}
    </select>
  );
}