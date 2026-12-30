export function duration(seconds) {
  const t = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(t / 3600),
    m = Math.floor(t / 60) % 60,
    s = t % 60;
  return [h ? h + "h" : "", m || h ? m + "m" : "", s + "s"]
    .filter(Boolean)
    .join(" ");
}
