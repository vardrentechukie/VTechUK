/** How often a foreground request refreshes a device's "last seen" time. The idle timeout is at least 5 minutes, so this loses nothing. */
export const DEVICE_TOUCH_MS = 30_000;

/** Whether this request should write the device's last-seen time: always for a new device, never for background polling, otherwise at most every 30 seconds. */
export function shouldTouchDevice(device: { seen_at: number } | undefined, now: number, background: boolean): boolean {
  if (!device) return true;
  if (background) return false;
  return now - device.seen_at >= DEVICE_TOUCH_MS;
}
