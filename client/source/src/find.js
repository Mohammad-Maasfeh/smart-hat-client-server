// Finding the hat on the hotspot by itself, so nobody has to read its IP off the LED matrix.
// An iPhone hotspot gives the devices that join it the addresses 172.20.10.2 to 172.20.10.14 (the phone
// itself is 172.20.10.1). The page asks GET /data at all 13 at the same time; the one that answers with the
// hat's JSON (it has "dist_cm" and "alert_cm") is the hat. An address with nobody there never answers, so
// each question gives up after 1.5 s, and the whole search is over in about 1.5 s.

// the 13 addresses an iPhone hotspot can give: 172.20.10.2 to 172.20.10.14
export const HOTSPOT_IPS = Array.from({ length: 13 }, (_, i) => `172.20.10.${i + 2}`);
const ASK_MS = 1500;     // an address that has not answered in 1.5 s is not the hat
const FIRST_MS = 300;    // the last address that worked is asked alone for 0.3 s first (a hat answers in about 0.1 s)
const LATE_MS = 100;     // a timer that runs more than 0.1 s late means the page was busy (see patientTimer)
const GRACE_MS = 200;    // then it gives up 0.2 s later, once the page has read what came in meanwhile

// true when an answer looks like the hat's /data answer: a list of distances and an alert distance
export function isHatJson(j) {
  return !!j && typeof j === 'object' && Array.isArray(j.dist_cm) && typeof j.alert_cm === 'number';
}

// Like setTimeout(fn, ms), for "give up on this address". While the page opens, drawing the 3D hat can keep
// the page busy for a second or more (on a slow laptop), and an answer that came in then waits to be read.
// A timer can only run once the page is free again, so if it runs late, the page was busy: it gives up 0.2 s
// later instead, after the page has read the answers that were waiting. Gives back a function that cancels it.
function patientTimer(ms, fn) {
  const due = performance.now() + ms;
  let id = setTimeout(() => {
    if (performance.now() - due > LATE_MS) id = setTimeout(fn, GRACE_MS);   // late: the page was busy
    else fn();
  }, ms);
  return () => clearTimeout(id);
}

// Ask one address once. Gives back the address if the hat answered there, otherwise null; it never fails.
// stop: when the hat is found somewhere else (or the search is called off), every question still waiting ends.
async function ask(host, stop) {
  const ctl = new AbortController();
  let cancel = patientTimer(ASK_MS, () => ctl.abort());
  const onStop = () => ctl.abort();
  stop.addEventListener('abort', onStop);
  try {
    const res = await fetch(`http://${host}/data`, { cache: 'no-store', mode: 'cors', signal: ctl.signal });
    // something answered at this address: the 1.5 s is over; its JSON gets 1.5 s of its own
    cancel();
    cancel = patientTimer(ASK_MS, () => ctl.abort());
    if (!res.ok) return null;
    return isHatJson(await res.json()) ? host : null;
  } catch {
    return null;   // nobody there, refused, too slow, stopped, or an answer that is not JSON
  } finally {
    cancel();
    stop.removeEventListener('abort', onStop);
  }
}

// Find the hat. first: the last address where the hat answered ('' if none), asked before the others.
// signal: an AbortSignal that calls the search off (for example when someone types an address and connects).
// Gives back the hat's address, such as "172.20.10.4", or null when nothing answered (or the search was called off).
export async function findHat({ first = '', signal } = {}) {
  const stop = new AbortController();
  const callOff = () => stop.abort();
  if (signal?.aborted) return null;
  signal?.addEventListener('abort', callOff);
  let found = null;
  const tryHost = (host) => ask(host, stop.signal).then((h) => {
    if (h && !found) { found = h; stop.abort(); }   // the first hat to answer wins; the other questions end at once
  });
  try {
    const asks = [];
    if (first) {
      asks.push(tryHost(first));
      // wait up to 0.3 s for the last address that worked; the others are asked only if it is quiet
      await Promise.race([asks[0], new Promise((r) => setTimeout(r, FIRST_MS))]);
    }
    if (!found && !stop.signal.aborted) {
      for (const ip of HOTSPOT_IPS) if (ip !== first) asks.push(tryHost(ip));
    }
    await Promise.all(asks);
    return signal?.aborted ? null : found;
  } finally {
    signal?.removeEventListener('abort', callOff);
  }
}
