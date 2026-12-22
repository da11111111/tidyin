export function playbackTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  return (hours ? hours + ':' + two(minutes) : String(minutes)) + ':' + two(seconds % 60);
}
