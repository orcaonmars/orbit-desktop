export function horizonPosition(date: Date): { x: number; y: number; moon: boolean } {
  const minutes = date.getHours() * 60 + date.getMinutes();
  const moon = minutes < 360 || minutes >= 1080;
  const elapsed = moon ? (minutes + 360) % 1440 : minutes - 360;
  const angle = Math.PI * elapsed / 720;
  return { x: 160 - 156 * Math.cos(angle), y: 65 - 61 * Math.sin(angle), moon };
}

export function greeting(date: Date, name?: string): string {
  const hour = date.getHours();
  if (hour < 5 || hour >= 23) return 'Still up?';
  const words = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = name?.trim().split(/\s+/)[0];
  return first ? words + ', ' + first : words;
}
