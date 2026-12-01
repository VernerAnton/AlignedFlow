import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import { playPulseTone, playRingTone, playSide2Chime, playExerciseCompleteSound, playExerciseStartSound, playDoneSound, playEndingTick, unlockAudio } from "./sounds";
import { sendNotification } from "./notifications";
import { computeSectionColors, isChoiceCard, resolveExercise, isVariableCard, variableMax, stepLength, VARIABLE_MIN, hasUnevenSides, sideLengths, sideNames } from "./dataStore";
import useWakeLock from "./useWakeLock";

const SWITCH_RING_COUNT = 5;
// Seconds before the end of the switch window where the soft pulse tone starts.
// Below that the window is silent — a long switch shouldn't tick like a
// metronome at bedtime. The glow pulse stays visible throughout regardless.
const SWITCH_PULSE_COUNT = 15;
// Final seconds of the get-into-position gap that show rings + a 3/2/1 number
const TRANSITION_RING_COUNT = 3;
// Seconds before an exercise ends where the warning tick starts — gives the
// completion sound a runway instead of arriving as a single surprise beep.
const EXERCISE_END_LEAD_COUNT = 8;
// A card waiting for a tap stops holding the screen awake after this long, so
// a phone left on the floor doesn't stay lit all night. The next tap takes the
// lock back.
const READY_WAKE_MS = 10 * 60 * 1000;

function getEffectiveDuration(ex, switchBuffer) {
  return ex.bilateral ? ex.duration + switchBuffer : ex.duration;
}

function getSwitchWindow(ex, switchBuffer) {
  if (!ex.bilateral) return null;
  // Uneven sides: the switch comes once the first side's time is up, and the
  // second side's time is what's left after it. An even card keeps the
  // midpoint arithmetic below, so it lands on exactly the seconds it always has.
  if (hasUnevenSides(ex)) {
    const second = sideLengths(ex)[1];
    return { start: second + switchBuffer, end: second };
  }
  const eff = getEffectiveDuration(ex, switchBuffer);
  const midpoint = Math.floor(eff / 2);
  return {
    start: midpoint + Math.floor(switchBuffer / 2),
    end: midpoint - Math.ceil(switchBuffer / 2),
  };
}

function useWindowSize() {
  const [s, setS] = useState({ w: typeof window !== "undefined" ? window.innerWidth : 800, h: typeof window !== "undefined" ? window.innerHeight : 700 });
  useEffect(() => {
    const fn = () => setS({ w: window.innerWidth, h: window.innerHeight });
    fn();
    window.addEventListener("resize", fn);
    return () => window.removeEventListener("resize", fn);
  }, []);
  return s;
}

// ── Rail ────────────────────────────────────────────────────────────────────

function TimerRail({ timeLeft, totalDuration, isMobile, color }) {
  const railW = isMobile ? 44 : 52;

  const tickInterval = totalDuration > 120 ? 60 : totalDuration > 60 ? 30 : totalDuration > 20 ? 10 : 5;
  const ticks = [];
  for (let t = totalDuration; t >= 0; t -= tickInterval) ticks.push(t);
  if (ticks[ticks.length - 1] !== 0) ticks.push(0);

  const fmt = (s) => {
    if (totalDuration > 60) {
      const m = Math.floor(s / 60), r = s % 60;
      return r === 0 ? `${m}m` : `${m}:${String(r).padStart(2, "0")}`;
    }
    return `${s}s`;
  };

  return (
    <div style={{ position: "absolute", top: 0, right: 0, bottom: 0, width: railW, zIndex: 10 }}>
      <div style={{ position: "absolute", left: isMobile ? 5 : 6, top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,0.1)" }} />


      {ticks.map((t) => {
        const raw = (1 - t / totalDuration) * 100;
        const pos = 2 + raw * 0.96;
        const isPast = t > timeLeft;
        const isActive = Math.abs(t - timeLeft) <= tickInterval * 0.6;
        return (
          <div key={t} style={{ position: "absolute", top: `${pos}%`, right: 0, display: "flex", alignItems: "center", flexDirection: "row-reverse", gap: 3, transform: "translateY(-50%)" }}>
            <div style={{ width: isMobile ? 6 : 10, height: 1, background: isActive ? color : "rgba(255,255,255,0.22)", opacity: isPast ? 0.3 : 1 }} />
            <span style={{ fontSize: isMobile ? "0.5rem" : "0.57rem", fontFamily: "'DM Mono', monospace", color: isActive ? color : "rgba(255,255,255,0.28)", opacity: isPast ? 0.4 : 1, whiteSpace: "nowrap", letterSpacing: "0.04em", textAlign: "right" }}>
              {fmt(t)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── Card ────────────────────────────────────────────────────────────────────

// Pulse keyframe for the card during switching
const pulseKeyframes = `
@keyframes ringDissolve {
  0% { opacity: 0.45; transform: scale(1); }
  50% { opacity: 0.2; transform: scale(1.06); }
  100% { opacity: 0; transform: scale(1.12); }
}
@keyframes doneFadeIn {
  from { opacity: 0; backdrop-filter: blur(0px); -webkit-backdrop-filter: blur(0px); }
  to   { opacity: 1; backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); }
}
.ev-scroll { scrollbar-width: none; -ms-overflow-style: none; }
.ev-scroll::-webkit-scrollbar { display: none; }
`;

// A card's step list scrolls inside the card, scrollbar hidden as on the work
// card, so these fades are what say there is more above or below.
function useScrollFades() {
  const [fades, setFades] = useState({ top: false, bottom: false });
  const elRef = useRef(null);
  const observerRef = useRef(null);
  const update = useCallback(() => {
    const el = elRef.current;
    if (!el) return;
    const top = el.scrollTop > 2;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setFades(f => (f.top === top && f.bottom === bottom) ? f : { top, bottom });
  }, []);
  const ref = useCallback((el) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    elRef.current = el;
    if (!el) return;
    update();
    // Size changes — a rotation, a font arriving, the card's height limit
    // moving — change whether there is more to see without any scrolling.
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild);
      observerRef.current = ro;
    }
  }, [update]);
  return { ref, onScroll: update, fades };
}

const scrollFade = (edge) => ({
  position: "absolute", left: 0, right: 0, [edge]: 0, height: 28, pointerEvents: "none",
  background: `linear-gradient(to ${edge === "top" ? "bottom" : "top"}, rgba(15,14,12,0.96), rgba(15,14,12,0))`,
});

function SwitchRings({ switchSecsLeft, color, cardRect, isMobile, railW }) {
  // Only show rings in the last SWITCH_RING_COUNT seconds
  if (switchSecsLeft > SWITCH_RING_COUNT || switchSecsLeft <= 0 || !cardRect) return null;

  // switchSecsLeft counts down: 5, 4, 3, 2, 1
  // Ring index 0 = innermost (closest to card), SWITCH_RING_COUNT-1 = outermost
  // A ring is visible if its index < switchSecsLeft
  // The ring currently dissolving is index === switchSecsLeft - 1

  // Elliptical spacing: tight horizontally (sides near rail/screen edge), wide vertically
  const spreadX = isMobile ? 7 : 10;
  const spreadY = isMobile ? 14 : 18;

  return (
    <>
      {Array.from({ length: SWITCH_RING_COUNT }, (_, ringIndex) => {
        const isVisible = ringIndex < switchSecsLeft;
        const isDissolvingNow = ringIndex === switchSecsLeft - 1;
        const sx = (ringIndex + 1) * spreadX;
        const sy = (ringIndex + 1) * spreadY;

        if (!isVisible && !isDissolvingNow) return null;

        // Elliptical border-radius to match the oval spread
        const brX = 10 + sx * 0.3;
        const brY = 10 + sy * 0.3;

        return (
          <div
            key={`ring-${ringIndex}-${switchSecsLeft}`}
            style={{
              position: "fixed",
              top: cardRect.top - sy,
              left: cardRect.left - sx,
              width: cardRect.width + sx * 2,
              height: cardRect.height + sy * 2,
              borderRadius: `${brY}px / ${brX}px`,
              border: `1px solid ${color}`,
              opacity: isDissolvingNow ? 0 : (0.45 - ringIndex * 0.06),
              animation: isDissolvingNow ? "ringDissolve 0.85s ease-out forwards" : "none",
              pointerEvents: "none",
              transition: isDissolvingNow ? "none" : "opacity 0.3s ease",
              zIndex: 4,
            }}
          />
        );
      })}
    </>
  );
}

// A variable card's length as the picker shows it: "12 min", or "1:30 min"
// for a default that isn't a whole minute.
function fmtLength(secs) {
  const m = Math.floor(secs / 60), r = secs % 60;
  return r ? `${m}:${String(r).padStart(2, "0")} min` : `${m} min`;
}

// " · Right 1:30 · Left 0:45" for an uneven card, " · both sides" for an even
// one — the variable card's length line, which shows what the split comes to.
function sidesSummary(ex) {
  if (!hasUnevenSides(ex)) return " · both sides";
  const [a, b] = sideLengths(ex);
  const [n1, n2] = sideNames(ex) ?? ["Side 1", "Side 2"];
  const clock = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  return ` · ${n1} ${clock(a)} · ${n2} ${clock(b)}`;
}

// `card` is the exercise as written; `ex` is it resolved against any pick.
// They are the same object for an ordinary card.
// `maxHeight` is set on the active card only: it is what makes the step list,
// not the whole card, give way when the content is taller than the screen.
function ExerciseCard({ card, ex, color, sideLabel, totalCount, showOptions, picked, onPick, lengthControl, compact, maxHeight }) {
  const scroll = useScrollFades();
  const choice = isChoiceCard(card);
  const optionCount = choice ? card.options.length : 0;
  const isPicked = choice && picked != null && !!card.options[picked];
  const listing = choice && (showOptions || !isPicked);

  // A choice card shows its heading and the moves to pick from until one is
  // running; after that it reads as that move, with the heading kept above it.
  const title = listing ? card.title : ex.title;
  const subtitle = listing ? card.subtitle : ex.subtitle;
  const note = listing ? card.note : ex.note;
  // A variable card's timing text would go stale the moment its length is
  // changed, so it shows the length itself instead.
  const timing = listing ? `${optionCount} option${optionCount === 1 ? "" : "s"}`
    : isVariableCard(card) ? `${fmtLength(ex.duration)}${ex.bilateral ? sidesSummary(ex) : ""}`
    : ex.timing;

  return (
    <div style={{ display: "flex", flexDirection: "column", maxHeight, padding: compact ? "1.25rem 1.15rem 1.1rem" : "1.75rem 1.75rem 1.5rem", overflow: "hidden" }}>
      <div style={{ flexShrink: 0, marginBottom: "0.85rem" }}>
        {/* The section name takes the free space and wraps; the side label and
            counter never shrink, so a long section can't push them off. */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "0.75rem", marginBottom: "0.4rem" }}>
          <span style={{ flex: "1 1 auto", minWidth: 0, overflowWrap: "anywhere", lineHeight: 1.5, fontSize: "0.6rem", letterSpacing: "0.16em", textTransform: "uppercase", color: color, fontFamily: "'DM Mono', monospace" }}>{ex.section}</span>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexShrink: 0, whiteSpace: "nowrap", lineHeight: 1.5 }}>
            {sideLabel && (
              <span style={{
                fontSize: "0.5rem", letterSpacing: "0.12em", textTransform: "uppercase",
                fontFamily: "'DM Mono', monospace", color: `${color}99`,
                padding: "0.1rem 0.4rem", border: `1px solid ${color}30`, borderRadius: 4,
                transition: "opacity 0.4s ease",
              }}>
                {sideLabel}
              </span>
            )}
            <span style={{ fontSize: "0.6rem", fontFamily: "'DM Mono', monospace", color: "rgba(255,255,255,0.2)", letterSpacing: "0.06em" }}>{String(ex.id).padStart(2, "0")} / {String(totalCount).padStart(2, "0")}</span>
          </div>
        </div>
        {choice && !listing && (
          <div style={{ fontSize: "0.58rem", fontFamily: "'DM Mono', monospace", color: "rgba(255,255,255,0.32)", letterSpacing: "0.06em", marginBottom: "0.25rem" }}>
            {card.title} · option {picked + 1} of {optionCount}
          </div>
        )}
        <div style={{ fontSize: "1.1rem", color: "#f0ece4", fontFamily: "Georgia, serif", lineHeight: 1.25, marginBottom: "0.35rem" }}>{title}</div>
        {subtitle && <div style={{ fontSize: "0.7rem", fontFamily: "'DM Mono', monospace", color: "rgba(255,255,255,0.42)", letterSpacing: "0.03em", lineHeight: 1.5, marginBottom: "0.3rem" }}>{subtitle}</div>}
        <div style={{ fontSize: "0.63rem", fontFamily: "'DM Mono', monospace", color: `${color}bb`, letterSpacing: "0.05em" }}>{timing}</div>
      </div>
      <div style={{ height: 1, background: "rgba(255,255,255,0.06)", marginBottom: "0.85rem", flexShrink: 0 }} />
      {lengthControl && (
        <div style={{ flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: "1.1rem", marginBottom: "0.9rem" }}>
          <button aria-label="Shorter" onClick={lengthControl.onShorter} disabled={ex.duration <= VARIABLE_MIN} style={stepperBtn(color, ex.duration <= VARIABLE_MIN)}>−</button>
          <div style={{ textAlign: "center", minWidth: 104 }}>
            <div style={{ fontSize: "1.45rem", fontFamily: "'DM Mono', monospace", color: "#f0ece4", letterSpacing: "0.02em" }}>{fmtLength(ex.duration)}</div>
            <div style={{ fontSize: "0.55rem", fontFamily: "'DM Mono', monospace", color: "rgba(255,255,255,0.32)", letterSpacing: "0.08em", marginTop: "0.15rem" }}>up to {fmtLength(lengthControl.max)}</div>
          </div>
          <button aria-label="Longer" onClick={lengthControl.onLonger} disabled={ex.duration >= lengthControl.max} style={stepperBtn(color, ex.duration >= lengthControl.max)}>+</button>
        </div>
      )}
      <div style={{ position: "relative", flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" }}>
      <div ref={scroll.ref} onScroll={scroll.onScroll} className="ev-scroll" data-steps style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", WebkitOverflowScrolling: "touch" }}>
        <div>
        {listing ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
            {card.options.map((opt, i) => {
              const r = resolveExercise(card, i);
              const selected = isPicked && picked === i;
              const meta = r.timing || `${r.duration}s`;
              // Buttons only while they can be picked: the peeking cards show
              // the same list, and must not take focus or swallow a tap.
              const rowStyle = {
                display: "flex", alignItems: "center", gap: "0.7rem", width: "100%", minHeight: 44,
                padding: "0.6rem 0.75rem", textAlign: "left", borderRadius: 8,
                border: `1px solid ${selected ? color + "aa" : color + "30"}`,
                background: selected ? `${color}18` : "rgba(255,255,255,0.02)",
                color: "#f0ece4", cursor: onPick ? "pointer" : "default",
                touchAction: "manipulation",
              };
              const content = (
                <>
                  <span style={{ fontSize: "0.6rem", fontFamily: "'DM Mono', monospace", color: `${color}99`, minWidth: 10 }}>{i + 1}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: "0.9rem", fontFamily: "Georgia, serif", lineHeight: 1.3 }}>{opt.title}</span>
                    <span style={{ display: "block", fontSize: "0.58rem", fontFamily: "'DM Mono', monospace", color: "rgba(255,255,255,0.38)", letterSpacing: "0.05em", marginTop: "0.15rem" }}>{meta}</span>
                  </span>
                  {r.bilateral && <span style={{ fontSize: "0.5rem", fontFamily: "'DM Mono', monospace", letterSpacing: "0.08em", color, border: `1px solid ${color}44`, borderRadius: 3, padding: "0.08rem 0.3rem" }}>B</span>}
                </>
              );
              return onPick
                ? <button key={i} onClick={() => onPick(i)} style={rowStyle}>{content}</button>
                : <div key={i} style={rowStyle}>{content}</div>;
            })}
          </div>
        ) : (
          // Numbered the way the work card's steps are, so a place in the
          // list survives looking away mid-stretch.
          ex.steps.map((step, i) => (
            <div key={i} style={{ display: "flex", gap: "0.8rem", alignItems: "flex-start", marginBottom: "0.5rem" }}>
              <div style={{ width: 20, height: 20, borderRadius: "50%", background: `${color}22`, border: `1px solid ${color}55`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "0.65rem", color, flexShrink: 0, fontFamily: "'DM Mono', monospace", marginTop: "0.1rem" }}>{i + 1}</div>
              <span style={{ fontSize: "0.85rem", color: "#ccc8be", lineHeight: 1.65 }}>{step}</span>
            </div>
          ))
        )}
        {note && (
          <div data-note style={{ marginTop: "0.85rem", padding: "0.7rem 0.9rem", background: "rgba(255,255,255,0.03)", borderRadius: 4, borderLeft: `2px solid ${color}44`, fontSize: "0.77rem", color: "#8a867e", lineHeight: 1.7, fontStyle: "italic" }}>
            {note}
          </div>
        )}
        </div>
      </div>
      {scroll.fades.top && <div data-fade="top" style={scrollFade("top")} />}
      {scroll.fades.bottom && <div data-fade="bottom" style={scrollFade("bottom")} />}
      </div>
    </div>
  );
}

const stepperBtn = (color, off) => ({
  width: 44, height: 44, borderRadius: 8, border: `1px solid ${off ? "rgba(255,255,255,0.08)" : color + "55"}`,
  background: "transparent", color: off ? "rgba(255,255,255,0.18)" : color, fontSize: "1.25rem",
  fontFamily: "'DM Mono', monospace", cursor: off ? "default" : "pointer", touchAction: "manipulation",
});

// ── Root ────────────────────────────────────────────────────────────────────

export default function EveningRoutine({ config, patchPreset, onRuntime }) {
  const exercises = config.exercises;
  const switchBuffer = config.switchBuffer;

  const sectionColorMap = useMemo(() => {
    const map = {};
    config.sections.forEach(s => { map[s.name] = computeSectionColors(s.color); });
    return map;
  }, [config.sections]);
  const getColors = (section) => sectionColorMap[section] || computeSectionColors("#c4956a");

  const { w: windowW, h: windowH } = useWindowSize();
  const isMobile = windowW < 600;
  const railW = isMobile ? 44 : 52;

  const PEEK_STRIP = isMobile ? 72 : 58;       // how much prev/next card shows
  // Clears the mode switcher pinned to the top of the screen, which on a phone
  // sat over the card's section and title.
  const TOP_INSET = isMobile ? 56 : PEEK_STRIP + 10;
  const BTN_CLEARANCE = 90;                      // space for floating controls
  const BOT_INSET = PEEK_STRIP + BTN_CLEARANCE;  // space reserved at bottom
  const containerH = windowH;
  const MAX_CARD_H = containerH - TOP_INSET - BOT_INSET;
  const CARD_TOP = TOP_INSET;                    // where active card starts

  // Session state
  const [index, setIndex] = useState(0);
  // ready = parked at the start of a card until it is tapped (tap-to-start, or
  // a choice card waiting for a pick). isPlaying is false there, so nothing
  // ticks, sounds or drains without needing its own guard.
  const [phase, setPhase] = useState("idle"); // idle | starting | ready | exercise | transition | done
  const [startCountdown, setStartCountdown] = useState(null); // 5 → 0 → null
  const [timeLeft, setTimeLeft] = useState(getEffectiveDuration(exercises[0], switchBuffer));
  const [isPlaying, setIsPlaying] = useState(false);

  // Which option each choice card was given this run, by exercise id. The ref
  // is what handlers read, so a pick and the start it triggers can happen in
  // the same tap without waiting for a render.
  const [choices, setChoices] = useState({});
  const choicesRef = useRef({});
  const setChoice = (id, optIdx) => {
    choicesRef.current = id == null ? {} : { ...choicesRef.current, [id]: optIdx };
    setChoices(choicesRef.current);
  };
  // Lengths set on variable cards this run, by exercise id — run state only,
  // like the picks above, so the preset keeps its default.
  const [lengths, setLengths] = useState({});
  const lengthsRef = useRef({});
  const setLength = (id, secs) => {
    lengthsRef.current = id == null ? {} : { ...lengthsRef.current, [id]: secs };
    setLengths(lengthsRef.current);
  };
  const resolveCard = (ex, choice, length) => {
    const r = resolveExercise(ex, choice);
    return length != null ? { ...r, duration: length } : r;
  };
  // Every card as it will actually run. Timing reads these rather than the raw
  // exercises, so a picked option's own duration and sides, or a chosen
  // length, apply everywhere.
  const resolved = useMemo(
    () => exercises.map(ex => resolveCard(ex, choices[ex.id], lengths[ex.id])),
    [exercises, choices, lengths]
  );
  // The same from the refs, for handlers that act before the next render.
  const runAs = (i) => resolveCard(exercises[i], choicesRef.current[exercises[i].id], lengthsRef.current[exercises[i].id]);
  const isUnpicked = (i) => isChoiceCard(exercises[i]) && choicesRef.current[exercises[i].id] == null;
  const needsWait = (i) => !!config.tapToStart || isChoiceCard(exercises[i]) || isVariableCard(exercises[i]);

  // The transition gap is either the preset's get-into-position time or, after
  // a tap, a short count-in. The count-in starts from a full card, so the fill
  // stays full through it rather than draining and refilling.
  const [gap, setGapState] = useState({ len: config.transitionTime, countIn: false });
  const gapRef = useRef(gap);
  const setGap = (g) => { gapRef.current = g; setGapState(g); };

  const [muted, setMuted] = useState(() => config.muted ?? false);
  const mutedRef = useRef(config.muted ?? false);
  const toggleMuted = () => { setMuted(m => { const next = !m; mutedRef.current = next; return next; }); };

  // Persist muted setting into this preset. Skipped on mount for the same
  // reason work mode skips its own: with sync on, writing back what was just
  // read is a network write per app open, and can land stale over a change
  // made elsewhere.
  // Compared by value rather than counting runs — StrictMode invokes effects
  // twice in development, so a first-run flag would let the second pass write.
  const lastMutedRef = useRef(null);
  useEffect(() => {
    if (lastMutedRef.current === muted) return;
    const first = lastMutedRef.current === null;
    lastMutedRef.current = muted;
    if (first) return;
    patchPreset({ muted });
  }, [muted]);

  // Tells App whether a routine is under way here, so a preset edit arriving
  // from another device waits rather than restarting the run in progress.
  // "Under way" rather than "ticking": a card waiting for its tap, or a pause
  // mid-routine, is still a run that a remount would throw away. The key keeps
  // its old name because sync reads it.
  const underway = phase !== "idle" && phase !== "done";
  useEffect(() => {
    onRuntime?.({ isPlaying: underway });
  }, [underway, onRuntime]);
  // Leaving the mode unmounts it and ends the run, and nothing else would
  // clear the flag — sync would otherwise hold changes back indefinitely.
  useEffect(() => () => onRuntime?.({ isPlaying: false }), [onRuntime]);

  // The screen stays on while the routine runs or a card is waiting for its
  // tap — a phone that locks itself in between has to be unlocked to be tapped.
  // A deliberate pause lets it sleep.
  const [readyStale, setReadyStale] = useState(false);
  useEffect(() => {
    setReadyStale(false);
    if (phase !== "ready") return;
    const t = setTimeout(() => setReadyStale(true), READY_WAKE_MS);
    return () => clearTimeout(t);
  }, [phase, index]);
  const reacquireWakeLock = useWakeLock(isPlaying || (phase === "ready" && !readyStale));

  // Bilateral sub-phase — derived from timeLeft for bilateral exercises
  // "side1" | "switching" | "side2" | null (for non-bilateral)
  const curEx = resolved[index];
  const switchWindow = getSwitchWindow(curEx, switchBuffer);
  const subPhase = (() => {
    if (!curEx.bilateral || phase !== "exercise") return null;
    if (!switchWindow) return null;
    if (timeLeft > switchWindow.start) return "side1";
    if (timeLeft > switchWindow.end) return "switching";
    return "side2";
  })();

  // How many seconds left in the switch (for ring display)
  const switchSecsLeft = subPhase === "switching" && switchWindow
    ? timeLeft - switchWindow.end
    : 0;

  // Get-into-position countdown — the final seconds of the transition gap.
  // Derived from the existing timeLeft tick, so no extra timer is needed.
  // Clamped in case an imported config has a transitionTime below the ring count.
  const transitionRingCount = Math.min(TRANSITION_RING_COUNT, gap.len);
  const transitionCountdown = phase === "transition" && timeLeft > 0 && timeLeft <= transitionRingCount
    ? timeLeft
    : 0;

  // ── Sound effects for bilateral switch ────────────────────────────────
  const prevSubPhaseRef = useRef(null);

  // Pulse + ring tones — fire once per second tick during switching
  useEffect(() => {
    if (!isPlaying || phase !== "exercise" || subPhase !== "switching") return;
    if (switchSecsLeft > SWITCH_PULSE_COUNT) return;
    if (switchSecsLeft > SWITCH_RING_COUNT) {
      playPulseTone(mutedRef.current);
    } else if (switchSecsLeft > 0) {
      playRingTone(mutedRef.current);
    }
  }, [timeLeft]);

  // Ending tick — warns the exercise is about to finish, once per second for
  // the final EXERCISE_END_LEAD_COUNT seconds. Skips the switch window itself
  // so it never overlaps the pulse/ring tones above.
  useEffect(() => {
    if (!isPlaying || phase !== "exercise" || subPhase === "switching") return;
    if (timeLeft > 0 && timeLeft <= EXERCISE_END_LEAD_COUNT) {
      playEndingTick(mutedRef.current);
    }
  }, [timeLeft]);

  // Side-2 chime — fires once when switching ends
  useEffect(() => {
    if (prevSubPhaseRef.current === "switching" && subPhase === "side2") {
      playSide2Chime(mutedRef.current);
    }
    prevSubPhaseRef.current = subPhase;
  }, [subPhase]);

  // Track the active card's bounding rect for ring positioning
  const [cardRect, setCardRect] = useState(null);
  const cardRectRef = useRef(null);

  // Animation — we track the "visual index" separately from the logical index.
  // On navigate: logical index updates instantly, visual index animates to match.
  const [animOffset, setAnimOffset] = useState(0); // -1, 0, 1 — offset from logical index
  const isAnimRef = useRef(false);
  const cardRef = useRef(null);
  const [measuredH, setMeasuredH] = useState(300);
  const [isTransitioning, setIsTransitioning] = useState(false);

  // Refs for timer closure safety
  const indexRef = useRef(0);
  const phaseRef = useRef("idle");

  useEffect(() => { indexRef.current = index; }, [index]);

  // A choice card changes height without changing index — the option list is
  // swapped for the picked move's steps — so the pick and the list's
  // visibility count as reasons to measure too.
  const curPick = choices[exercises[index].id];
  const showOptions = isChoiceCard(exercises[index]) && (phase === "idle" || phase === "ready");
  const showLength = isVariableCard(exercises[index]) && (phase === "idle" || phase === "ready");
  useLayoutEffect(() => {
    // Don't re-measure during switching — the overlay can cause sub-pixel reflow
    if (subPhase === "switching") return;
    if (cardRef.current) {
      setMeasuredH(cardRef.current.offsetHeight);
      const r = cardRef.current.getBoundingClientRect();
      setCardRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      cardRectRef.current = { top: r.top, left: r.left, width: r.width, height: r.height };
    }
  }, [index, curPick, showOptions, showLength]);

  // Update card rect on resize or animation settle
  useEffect(() => {
    const updateRect = () => {
      if (cardRef.current) {
        const r = cardRef.current.getBoundingClientRect();
        setCardRect({ top: r.top, left: r.left, width: r.width, height: r.height });
        cardRectRef.current = { top: r.top, left: r.left, width: r.width, height: r.height };
      }
    };
    window.addEventListener("resize", updateRect);
    // Update after card transitions settle, and re-measure periodically during switching
    const t = setTimeout(updateRect, 1000);
    const interval = subPhase === "switching" || phase === "transition" ? setInterval(updateRect, 500) : null;
    return () => {
      window.removeEventListener("resize", updateRect);
      clearTimeout(t);
      if (interval) clearInterval(interval);
    };
  }, [index, subPhase, phase, curPick, showLength]);

  // Re-measure whenever the active card changes size for any reason — a
  // rotation re-wrapping its text, the height limit moving with the window —
  // not only when the card itself changes. Still skipped while switching
  // sides, for the same reflow jitter as above.
  const subPhaseRef = useRef(subPhase);
  subPhaseRef.current = subPhase;
  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (subPhaseRef.current === "switching") return;
      const h = el.offsetHeight;
      setMeasuredH(prev => (Math.abs(prev - h) < 1 ? prev : h));
      const r = el.getBoundingClientRect();
      setCardRect({ top: r.top, left: r.left, width: r.width, height: r.height });
      cardRectRef.current = { top: r.top, left: r.left, width: r.width, height: r.height };
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [index]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);


  const slide = (dir, speed) => {
    const spd = speed || 900;
    if (isAnimRef.current) return;
    isAnimRef.current = true;
    setIsTransitioning(true);
    transitionSpeedRef.current = spd;
    setAnimOffset(dir === "fwd" ? 1 : -1);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setAnimOffset(0);
      });
    });
    setTimeout(() => { isAnimRef.current = false; setIsTransitioning(false); }, spd);
  };

  // Rewind state for rolodex reset
  const rewindingRef = useRef(false);
  const rewindIntervalRef = useRef(null);
  const transitionSpeedRef = useRef(900); // default card transition ms

  // ── Smooth fill interpolation ───────────────────────────────────────────
  // The integer timeLeft drives display and phase logic.
  // smoothFillPct is a continuous 0-100 value updated at 60fps for the waterline.
  // We track the real clock time when each second-segment starts, then interpolate
  // within that segment using performance.now().
  const [smoothFillPct, setSmoothFillPct] = useState(100);
  const segmentStartRef = useRef(null);    // performance.now() when current second started
  const segmentFromRef = useRef(100);      // fillPct at start of current second-segment
  const segmentToRef = useRef(100);        // fillPct at end of current second-segment
  const segmentDurationRef = useRef(1000); // ms — normally 1s, shorter for reset animation
  const resetAnimatingRef = useRef(false);
  const rafRef = useRef(null);
  const isPlayingRef = useRef(false);
  const startPulseTickRef = useRef(null); // resets each countdown second for pulse sync
  const [pulseOpacity, setPulseOpacity] = useState(0);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);

  // Compute what fillPct should be for a given timeLeft value
  const computeFill = (tl, ph, dur) => {
    if (ph === "idle" || ph === "starting" || ph === "ready") return 100;
    if (ph === "transition") return gapRef.current.countIn ? 100 : dur > 0 ? (1 - tl / dur) * 100 : 100;
    return dur > 0 ? (tl / dur) * 100 : 0;
  };

  // Countdown tick using Web Worker and Date.now() for background accuracy
  const workerRef = useRef(null);
  const lastTickRef = useRef(null);

  useEffect(() => {
    if (!isPlaying || phase === "idle" || phase === "done" || phase === "starting") {
      if (workerRef.current) {
        workerRef.current.postMessage('stop');
      }
      lastTickRef.current = null;
      return;
    }

    if (!workerRef.current) {
      workerRef.current = new Worker(new URL('./timerWorker.js', import.meta.url));
      workerRef.current.onmessage = () => {
        const now = Date.now();
        if (lastTickRef.current) {
          const delta = Math.floor((now - lastTickRef.current) / 1000);
          if (delta > 0) {
            setTimeLeft((t) => Math.max(0, t - delta));
            lastTickRef.current += delta * 1000; // Keep remainder for next tick
          }
        } else {
          lastTickRef.current = now;
          setTimeLeft((t) => Math.max(0, t - 1));
        }
      };
    }

    lastTickRef.current = Date.now();
    workerRef.current.postMessage('start');

    return () => {
      if (workerRef.current) {
        workerRef.current.postMessage('stop');
      }
    };
  }, [isPlaying, phase, index]);

  // Cleanup worker on unmount
  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate();
      }
    };
  }, []);

  // Start countdown — decrements every second while in "starting" phase
  useEffect(() => {
    if (!isPlaying || phase !== "starting") return;
    const id = setInterval(() => setStartCountdown(c => Math.max(0, (c ?? 5) - 1)), 1000);
    return () => clearInterval(id);
  }, [isPlaying, phase]);

  // Reset pulse clock each countdown tick so RAF can sync to it
  useEffect(() => {
    if (phase !== "starting" || startCountdown === null || startCountdown === 0) return;
    startPulseTickRef.current = performance.now();
  }, [startCountdown, phase]);

  // When countdown hits 0, kick off the real exercise
  useEffect(() => {
    if (phase !== "starting" || startCountdown !== 0) return;
    setPhase("exercise"); phaseRef.current = "exercise";
    setTimeLeft(getEffectiveDuration(resolved[index], switchBuffer));
    setStartCountdown(null);
    playExerciseStartSound(mutedRef.current);
  }, [startCountdown, phase]);

  // Ring tone on each countdown tick
  useEffect(() => {
    if (!isPlaying || phase !== "starting" || startCountdown === null || startCountdown === 0) return;
    playRingTone(mutedRef.current);
  }, [startCountdown]);

  // Ring tone on each tick of the get-into-position countdown (3 → 2 → 1)
  useEffect(() => {
    if (!isPlaying || phase !== "transition" || transitionCountdown <= 0) return;
    playRingTone(mutedRef.current);
  }, [timeLeft]);

  // When timeLeft changes (new second tick), set up the next interpolation segment
  useEffect(() => {
    if (resetAnimatingRef.current) return;
    const dur = phaseRef.current === "transition" ? gapRef.current.len : getEffectiveDuration(resolved[indexRef.current], switchBuffer);
    const currentFill = computeFill(timeLeft, phaseRef.current, dur);
    const nextFill = computeFill(Math.max(0, timeLeft - 1), phaseRef.current, dur);

    if (!isPlayingRef.current || phaseRef.current === "idle" || phaseRef.current === "done") {
      segmentStartRef.current = null;
      segmentFromRef.current = currentFill;
      segmentToRef.current = currentFill;
      setSmoothFillPct(currentFill);
      return;
    }

    segmentDurationRef.current = 1000;
    segmentStartRef.current = performance.now();
    segmentFromRef.current = currentFill;
    segmentToRef.current = nextFill;
  }, [timeLeft, phase]);

  // Also snap when pausing/resuming or changing phase
  useEffect(() => {
    if (resetAnimatingRef.current) return;
    if (!isPlaying) {
      segmentStartRef.current = null;
      segmentFromRef.current = smoothFillPct;
      segmentToRef.current = smoothFillPct;
    } else {
      const dur = phaseRef.current === "transition" ? gapRef.current.len : getEffectiveDuration(resolved[indexRef.current], switchBuffer);
      const nextFill = computeFill(Math.max(0, timeLeft - 1), phaseRef.current, dur);
      segmentDurationRef.current = 1000;
      segmentStartRef.current = performance.now();
      segmentFromRef.current = smoothFillPct;
      segmentToRef.current = nextFill;
    }
  }, [isPlaying]);

  // RAF loop — runs continuously, interpolates fill + computes pulse
  useEffect(() => {
    const tick = () => {
      if (segmentStartRef.current !== null && (isPlayingRef.current || resetAnimatingRef.current)) {
        const elapsed = performance.now() - segmentStartRef.current;
        const t = Math.min(1, elapsed / segmentDurationRef.current);
        const eased = resetAnimatingRef.current ? 1 - Math.pow(1 - t, 3) : t;
        const interpolated = segmentFromRef.current + (segmentToRef.current - segmentFromRef.current) * eased;
        setSmoothFillPct(interpolated);
        // Pulse: sine curve over each second (use wall-clock for "starting" so every tick cycles)
        const pulseT = phaseRef.current === "starting" && startPulseTickRef.current !== null
          ? Math.min(1, (performance.now() - startPulseTickRef.current) / 1000)
          : t;
        const pulse = (Math.sin(pulseT * Math.PI * 2 - Math.PI / 2) + 1) / 2;
        setPulseOpacity(pulse);
        if (t >= 1 && resetAnimatingRef.current) {
          resetAnimatingRef.current = false;
          segmentStartRef.current = null;
          segmentFromRef.current = 100;
          segmentToRef.current = 100;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, []);

  // Handle hitting 0
  useEffect(() => {
    if (timeLeft !== 0 || !isPlaying || phaseRef.current === "idle" || phaseRef.current === "done") return;
    if (phaseRef.current === "exercise") {
      const next = indexRef.current + 1;
      if (next >= exercises.length) {
        setIsPlaying(false); setPhase("done"); phaseRef.current = "done";
        playDoneSound(mutedRef.current);
        sendNotification("Evening Routine Complete", "All exercises finished. Sleep well.");
      } else {
        slide("fwd");
        setIndex(next); indexRef.current = next;
        playExerciseCompleteSound(mutedRef.current);
        if (needsWait(next)) {
          enterReady(next);
          // Wake lock is dropped while hidden, so a phone that has wandered
          // off to another app is the one that needs telling.
          if (document.visibilityState === "hidden") sendNotification("Ready when you are", `Tap to start ${exercises[next].title}.`);
        } else {
          setGap({ len: config.transitionTime, countIn: false });
          setPhase("transition"); phaseRef.current = "transition";
          setTimeLeft(config.transitionTime);
        }
      }
    } else if (phaseRef.current === "transition") {
      setPhase("exercise"); phaseRef.current = "exercise";
      setTimeLeft(getEffectiveDuration(resolved[indexRef.current], switchBuffer));
      playExerciseStartSound(mutedRef.current);
    }
  }, [timeLeft, isPlaying]);

  // Park on card i until it is tapped. The waterline refills over the same
  // short ease Reset uses, rather than jumping from empty to full.
  const enterReady = (i) => {
    setIsPlaying(false);
    setPhase("ready"); phaseRef.current = "ready";
    setTimeLeft(getEffectiveDuration(runAs(i), switchBuffer));
    resetAnimatingRef.current = true;
    segmentDurationRef.current = 600;
    segmentStartRef.current = performance.now();
    segmentFromRef.current = smoothFillPct;
    segmentToRef.current = 100;
  };

  // The one way out of ready — a tap anywhere, Space, START, or picking an
  // option. Runs inside the gesture, which is what iOS needs to wake audio
  // after a screen lock and to grant the wake lock again. Gated on phaseRef so
  // a double tap starts the card once instead of starting and pausing it.
  const beginCard = () => {
    if (phaseRef.current !== "ready" || isUnpicked(indexRef.current) || rewindingRef.current) return;
    startedAtRef.current = Date.now();
    unlockAudio();
    reacquireWakeLock();
    if (resetAnimatingRef.current) {
      resetAnimatingRef.current = false;
      segmentStartRef.current = null;
      segmentFromRef.current = 100;
      segmentToRef.current = 100;
      setSmoothFillPct(100);
    }
    // The count-in is the ordinary transition gap, shortened — so its rings,
    // ring tones, Get Ready overlay and start sound all come for free.
    setGap({ len: TRANSITION_RING_COUNT, countIn: true });
    setPhase("transition"); phaseRef.current = "transition";
    setTimeLeft(TRANSITION_RING_COUNT);
    setIsPlaying(true);
  };

  // When the last start happened. The tap that starts a card lands where the
  // button now reads PAUSE, so the second half of a double tap would undo it.
  const startedAtRef = useRef(0);
  const DOUBLE_TAP_MS = 500;

  const startRoutine = () => {
    startedAtRef.current = Date.now();
    unlockAudio();
    reacquireWakeLock();
    setPhase("starting"); phaseRef.current = "starting";
    setStartCountdown(5);
    setIsPlaying(true);
  };

  // Picking a move on a choice card. Before the routine has begun it is also
  // the Play press; on a waiting card it is the tap.
  const pickOption = (optIdx) => {
    const ph = phaseRef.current;
    if ((ph !== "idle" && ph !== "ready") || rewindingRef.current) return;
    const card = exercises[indexRef.current];
    if (!isChoiceCard(card) || !card.options[optIdx]) return;
    setChoice(card.id, optIdx);
    setTimeLeft(getEffectiveDuration(resolveExercise(card, optIdx), switchBuffer));
    if (ph === "ready") beginCard();
    else startRoutine();
  };

  // − / + on a variable card, before it starts. Moves the rail with it, so the
  // length on screen is the one that will run.
  const adjustLength = (dir) => {
    const ph = phaseRef.current;
    if ((ph !== "idle" && ph !== "ready") || rewindingRef.current) return;
    const i = indexRef.current;
    const card = exercises[i];
    if (!isVariableCard(card)) return;
    const current = runAs(i).duration;
    const next = stepLength(current, dir, variableMax(card));
    if (next === current) return;
    setLength(card.id, next);
    setTimeLeft(getEffectiveDuration({ ...runAs(i), duration: next }, switchBuffer));
  };

  const onPlayPause = () => {
    if (phase === "done") return;
    if (phase === "ready") { beginCard(); return; }
    if (!isPlaying && phase === "idle") {
      // Nothing to count down to until a move is picked.
      if (isUnpicked(indexRef.current)) { reacquireWakeLock(); enterReady(indexRef.current); return; }
      startRoutine();
      return;
    }
    if (isPlaying && Date.now() - startedAtRef.current < DOUBLE_TAP_MS) return;
    if (!isPlaying) { unlockAudio(); reacquireWakeLock(); }
    setIsPlaying((p) => !p);
  };

  const onReset = () => {
    setIsPlaying(false);
    setPhase("idle"); phaseRef.current = "idle";
    setStartCountdown(null);
    setChoice(null);
    setLength(null);
    setGap({ len: config.transitionTime, countIn: false });

    // If already at first card, just reset timer
    if (indexRef.current === 0) {
      setTimeLeft(getEffectiveDuration(exercises[0], switchBuffer));
      resetAnimatingRef.current = true;
      segmentDurationRef.current = 600;
      segmentStartRef.current = performance.now();
      segmentFromRef.current = smoothFillPct;
      segmentToRef.current = 100;
      return;
    }

    // Start rolodex rewind — flip backwards through cards
    if (rewindingRef.current) return; // already rewinding
    rewindingRef.current = true;
    isAnimRef.current = false; // unlock in case a transition was in progress

    const REWIND_STEP = 280; // ms per card
    const REWIND_ANIM = 250; // card transition speed during rewind

    // Animate waterline back to 100% over the full rewind duration
    const cardsToRewind = indexRef.current;
    resetAnimatingRef.current = true;
    segmentDurationRef.current = cardsToRewind * REWIND_STEP + REWIND_ANIM;
    segmentStartRef.current = performance.now();
    segmentFromRef.current = smoothFillPct;
    segmentToRef.current = 100;

    const step = () => {
      if (indexRef.current <= 0) {
        // Done rewinding
        clearInterval(rewindIntervalRef.current);
        rewindIntervalRef.current = null;
        rewindingRef.current = false;
        transitionSpeedRef.current = 900; // restore default
        setTimeLeft(getEffectiveDuration(exercises[0], switchBuffer));
        return;
      }
      const p = indexRef.current - 1;
      isAnimRef.current = false; // force unlock for next slide
      slide("bwd", REWIND_ANIM);
      setIndex(p); indexRef.current = p;
    };

    // First step immediately
    step();
    // Then step every REWIND_STEP ms
    rewindIntervalRef.current = setInterval(step, REWIND_STEP);
  };

  // Stepping to card t mid-routine parks on it if it would wait anyway, or if
  // the routine was already parked — skipping a card shouldn't start the next.
  const goTo = (t, dir) => {
    const ph = phaseRef.current;
    slide(dir); setIndex(t); indexRef.current = t;
    if (ph !== "idle" && ph !== "done" && (ph === "ready" || needsWait(t))) { enterReady(t); return; }
    if (isPlaying) { setPhase("exercise"); phaseRef.current = "exercise"; }
    else { setPhase("idle"); phaseRef.current = "idle"; }
    setTimeLeft(getEffectiveDuration(resolved[t], switchBuffer));
  };

  const onNext = () => {
    if (index >= exercises.length - 1 || isAnimRef.current || rewindingRef.current) return;
    goTo(index + 1, "fwd");
  };

  const onPrev = () => {
    if (index <= 0 || isAnimRef.current || rewindingRef.current) return;
    goTo(index - 1, "bwd");
  };

  // Tap anywhere to start a waiting card. A click rather than a pointerdown:
  // the browser sends no click after a scroll or a drag, so reading a long
  // step list never starts the timer. Controls and option rows are buttons
  // and handle their own taps.
  const onSurfaceClick = (e) => {
    if (phaseRef.current !== "ready") return;
    if (e.target.closest?.("button, input, select, textarea, a")) return;
    beginCard();
  };

  // Space is the primary button, 1–9 pick an option. Ignored when focus is on
  // a control: Space on a focused button already clicks it, and Firefox can't
  // be stopped from doing so, so handling it here as well would start a card
  // and pause it again in one press. Handlers go through a ref because the
  // listener is attached once.
  const keyRef = useRef(null);
  keyRef.current = { onPlayPause, pickOption, adjustLength };
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target?.closest?.("button, input, select, textarea, a, [contenteditable]")) return;
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) keyRef.current.onPlayPause();
      } else if (/^[1-9]$/.test(e.key) && !e.repeat) {
        keyRef.current.pickOption(Number(e.key) - 1);
      } else if (e.key === "-" || e.key === "_") {
        keyRef.current.adjustLength(-1);
      } else if (e.key === "+" || e.key === "=") {
        keyRef.current.adjustLength(1);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const totalDuration = phase === "transition" ? gap.len : getEffectiveDuration(resolved[index], switchBuffer);
  // smoothFillPct is used for the waterline — continuous 60fps interpolation
  // Integer fillPct still needed for rail (which should snap to seconds)
  const fillPct = smoothFillPct;

  // Section-based colors
  const sectionColors = getColors(exercises[index].section);
  const COLOR = sectionColors.color;
  const bgColor = phase === "transition" ? sectionColors.transDim : sectionColors.dim;

  // A waiting choice card is started by its options, not the main button.
  const unpicked = phase === "ready" && isChoiceCard(exercises[index]) && curPick == null;
  const primaryLabel = isPlaying ? "PAUSE" : phase === "done" ? "DONE" : phase === "ready" ? (unpicked ? "CHOOSE" : "START") : "PLAY";
  const primaryInert = phase === "done" || unpicked;

  const btnBase = { border: "1px solid rgba(255,255,255,0.18)", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", transition: "all 0.15s" };

  return (
    <div onClick={onSurfaceClick} style={{ position: "relative", height: "100%", background: "#0f0e0c", overflow: "hidden", fontFamily: "Georgia, serif", touchAction: "manipulation", cursor: phase === "ready" && !unpicked ? "pointer" : undefined }}>
      <style dangerouslySetInnerHTML={{ __html: pulseKeyframes }} />

      {/* Fill background — drains as time passes (position driven by RAF, color transitions via CSS) */}
      <div style={{ position: "absolute", bottom: 0, left: 0, right: isMobile ? railW - 6 : railW - 7, height: `${fillPct}%`, background: bgColor, transition: "background 0.6s", pointerEvents: "none", zIndex: 0 }} />
      {/* Waterline glow */}
      <div style={{ position: "absolute", left: 0, right: isMobile ? railW - 6 : railW - 7, bottom: `${fillPct}%`, height: "80px", background: `linear-gradient(to top, ${COLOR}18, transparent)`, transform: "translateY(40px)", transition: "background 0.6s", pointerEvents: "none", zIndex: 1 }} />

      {/* Crisp waterline — full width */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 2, background: COLOR, opacity: 0.75, transform: `translateY(${(100 - fillPct) * containerH / 100}px)`, transition: "background 0.6s", pointerEvents: "none", zIndex: 2 }} />

      <TimerRail timeLeft={timeLeft} totalDuration={totalDuration} isMobile={isMobile} color={COLOR} />

      {/* Card stack */}
      <div style={{ position: "absolute", top: 0, left: 0, right: railW, height: containerH, overflow: subPhase === "switching" || transitionCountdown > 0 ? "visible" : "hidden", zIndex: 5 }}>

        {/* Transition countdown pill — positioned above the active card.
            Hidden during the final ring countdown, where the big number takes over. */}
        {phase === "transition" && transitionCountdown === 0 && cardRect && (
          <div style={{ position: "fixed", top: cardRect.top - 36, left: "50%", transform: "translateX(-50%)", zIndex: 15, pointerEvents: "none" }}>
            <div style={{ fontSize: "0.58rem", letterSpacing: "0.15em", textTransform: "uppercase", fontFamily: "'DM Mono', monospace", color: `${COLOR}88`, padding: "0.25rem 0.75rem", border: `1px solid ${COLOR}28`, borderRadius: 20, background: "rgba(15,14,12,0.88)", whiteSpace: "nowrap" }}>
              Get into position — {timeLeft}s
            </div>
          </div>
        )}

        {/* Waiting pill — same slot, for a card parked until it is tapped */}
        {phase === "ready" && cardRect && (
          <div style={{ position: "fixed", top: cardRect.top - 36, left: "50%", transform: "translateX(-50%)", zIndex: 15, pointerEvents: "none" }}>
            <div style={{ fontSize: "0.58rem", letterSpacing: "0.15em", textTransform: "uppercase", fontFamily: "'DM Mono', monospace", color: `${COLOR}cc`, padding: "0.25rem 0.75rem", border: `1px solid ${COLOR}44`, borderRadius: 20, background: "rgba(15,14,12,0.88)", whiteSpace: "nowrap" }}>
              {unpicked ? "Choose a move" : "Tap to start"}{isMobile ? "" : unpicked ? " · 1–9" : showLength ? " · space · −/+" : " · space"}
            </div>
          </div>
        )}

        {/* Cards */}
        {[-1, 0, 1, 2].map((rel) => {
          const ci = index + rel;
          if (ci < 0 || ci >= exercises.length) return null;
          const isCurrent = rel === 0;

          // Effective position includes animation offset
          const effectiveRel = rel + animOffset;

          // Opacity: smooth gradient based on effective position
          let opac;
          if (Math.abs(effectiveRel) < 0.01) opac = 1;
          else if (effectiveRel < 0) opac = Math.max(0, 0.35 + effectiveRel * 0.35);
          else if (effectiveRel <= 1) opac = 0.35 - (effectiveRel - 1) * 0.15;
          else opac = 0;

          // Scale: active card is 1, peek cards are slightly smaller
          const scale = Math.abs(effectiveRel) < 0.01 ? 1 : 0.97;

          // Y position based on effective position
          // On mobile: position card in upper third to reduce dead space above
          // On desktop: slight shift above center
          const upShift = isMobile ? measuredH * 0.25 : measuredH * 0.15;
          const centerY = Math.max(CARD_TOP, (containerH - measuredH) / 2 - upShift);
          let ty;
          if (Math.abs(effectiveRel) < 0.01) {
            ty = centerY;
          } else if (effectiveRel < 0) {
            // above: lerp from center to peek-top
            const peekTop = -(measuredH - PEEK_STRIP);
            ty = centerY + effectiveRel * (centerY - peekTop);
          } else if (effectiveRel <= 1) {
            // below: lerp from center to peek-bottom
            const peekBot = containerH - BOT_INSET + 10;
            ty = centerY + effectiveRel * (peekBot - centerY);
          } else {
            // off-screen below
            ty = containerH + 40;
          }

          const dur = isTransitioning ? `${transitionSpeedRef.current / 1000}s` : "0s";
          const ease = "cubic-bezier(0.16, 1, 0.3, 1)"; // expo out — fast start, gentle land

          const isSwitching = isCurrent && subPhase === "switching";
          const isStarting  = isCurrent && phase === "starting";
          // Final seconds of the get-into-position gap — same treatment as "Get Ready"
          const isCountingIn = isCurrent && transitionCountdown > 0;
          const isCued = isSwitching || isStarting || isCountingIn;

          // The peeking cards fade out toward the screen edge instead of
          // running on under the controls (next) or the mode switcher
          // (previous). The previous card's fade waits for the slide to end:
          // masking it as it leaves would cut it off mid-move.
          const peekMask = rel > 0
            ? `linear-gradient(to bottom, #000 0, #000 ${PEEK_STRIP - 14}px, transparent ${PEEK_STRIP + 14}px)`
            : rel < 0 && !isTransitioning
              ? `linear-gradient(to top, #000 0, #000 ${PEEK_STRIP / 2}px, transparent ${PEEK_STRIP}px)`
              : undefined;

          return (
            <div key={ci} ref={isCurrent ? cardRef : null} aria-current={isCurrent ? "step" : undefined} style={{
              position: "absolute", top: 0,
              left: isMobile ? 21 : 22,
              right: isMobile ? 14 : 22,
              maxWidth: 560,
              ...((!isMobile) && { left: 7, right: 0, marginLeft: "auto", marginRight: "auto" }),
              maxHeight: isCurrent ? MAX_CARD_H : undefined,
              transform: `translateY(${ty}px) scale(${scale})`,
              transformOrigin: "center top",
              transition: `transform ${dur} ${ease}, opacity ${dur} ${ease}`,
              opacity: opac,
              zIndex: 10 - Math.abs(rel),
              pointerEvents: isCurrent ? "auto" : "none",
              // Single overflow property — a sibling overflowY was being clobbered
              // by this shorthand anyway, and React warns on every cue toggle
              overflow: isCued ? "visible" : "hidden",
              maskImage: peekMask,
              WebkitMaskImage: peekMask,
            }}>
              {/* Glow overlay — opacity driven by RAF loop, synced to ring dissolves */}
              {isCued && (
                <div style={{
                  position: "absolute", inset: 0, borderRadius: 10,
                  boxShadow: `0 0 30px 10px ${COLOR}, 0 0 60px 22px ${COLOR}80, 0 0 95px 38px ${COLOR}40`,
                  opacity: 0.1 + pulseOpacity * 0.8,
                  pointerEvents: "none", zIndex: -1,
                }} />
              )}
              {/* Inner wrapper handles visual styling — keeps positioning container clean */}
              <div style={{
                background: "rgba(15,14,12,0.86)",
                backdropFilter: "blur(8px)",
                border: `1px solid ${isCurrent ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.04)"}`,
                borderRadius: 10,
                boxShadow: isCurrent && !isCued ? `0 0 40px ${COLOR}15, 0 2px 20px rgba(0,0,0,0.3)` : "0 2px 12px rgba(0,0,0,0.2)",
                overflow: "hidden",
              }}>
              {/* Exercise content — dims during switch, start countdown or get-into-position countdown */}
              <div style={{
                opacity: isCued ? 0.15 : 1,
                transition: "opacity 0.5s ease",
                filter: isCued ? "blur(1px)" : "none",
              }}>
                <ExerciseCard
                  card={exercises[ci]}
                  ex={resolved[ci]}
                  color={getColors(exercises[ci].section).color}
                  totalCount={exercises.length}
                  showOptions={isCurrent && showOptions}
                  picked={choices[exercises[ci].id]}
                  onPick={isCurrent && showOptions ? pickOption : null}
                  compact={isMobile}
                  maxHeight={isCurrent ? MAX_CARD_H - 2 : undefined}
                  lengthControl={isCurrent && showLength
                    ? { max: variableMax(exercises[ci]), onShorter: () => adjustLength(-1), onLonger: () => adjustLength(1) }
                    : null}
                  sideLabel={isCurrent && resolved[ci].bilateral && phase === "exercise"
                    ? (subPhase === "side1" ? (sideNames(resolved[ci])?.[0] ?? "Side 1") : subPhase === "side2" ? (sideNames(resolved[ci])?.[1] ?? "Side 2") : null)
                    : null
                  }
                />
              </div>

              {/* SWITCH SIDES overlay */}
              {isSwitching && (
                <div style={{
                  position: "absolute", inset: 0,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  pointerEvents: "none", zIndex: 5,
                }}>
                  <div style={{
                    fontSize: "0.9rem", letterSpacing: "0.3em", textTransform: "uppercase",
                    fontFamily: "'DM Mono', monospace", color: COLOR, opacity: 0.9,
                    textAlign: "center", padding: "0 1rem", lineHeight: 1.6,
                  }}>
                    {sideNames(curEx) ? `Switch to ${sideNames(curEx)[1]}` : "Switch Sides"} — {switchSecsLeft}s
                  </div>
                </div>
              )}

              {/* GET READY overlay — the opening 5-second countdown and the
                  final seconds of the get-into-position gap share this treatment */}
              {(isStarting || isCountingIn) && (
                <div style={{
                  position: "absolute", inset: 0,
                  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                  pointerEvents: "none", zIndex: 5,
                }}>
                  <div style={{
                    fontSize: "0.9rem", letterSpacing: "0.3em", textTransform: "uppercase",
                    fontFamily: "'DM Mono', monospace", color: COLOR, opacity: 0.9, marginBottom: "0.5rem",
                  }}>
                    Get Ready
                  </div>
                  <div style={{
                    fontSize: "2rem", fontFamily: "'DM Mono', monospace", color: COLOR, opacity: 0.6,
                  }}>
                    {isStarting ? startCountdown : transitionCountdown}
                  </div>
                </div>
              )}
              </div>{/* end inner wrapper */}
            </div>
          );
        })}
      </div>

      {/* Switch rings — outside card stack to avoid overflow:hidden clipping */}
      {subPhase === "switching" && cardRect && (
        <SwitchRings
          switchSecsLeft={switchSecsLeft}
          color={COLOR}
          cardRect={cardRect}
          isMobile={isMobile}
          railW={railW}
        />
      )}

      {/* Start countdown rings — same component, driven by startCountdown */}
      {phase === "starting" && cardRect && (
        <SwitchRings
          switchSecsLeft={startCountdown ?? 0}
          color={COLOR}
          cardRect={cardRect}
          isMobile={isMobile}
          railW={railW}
        />
      )}

      {/* Get-into-position rings — same component, driven by the 3-2-1 countdown */}
      {transitionCountdown > 0 && cardRect && (
        <SwitchRings
          switchSecsLeft={transitionCountdown}
          color={COLOR}
          cardRect={cardRect}
          isMobile={isMobile}
          railW={railW}
        />
      )}

      {/* Done screen — full-screen blurred backdrop over everything except the controls */}
      {phase === "done" && (
        <div style={{
          position: "absolute", inset: 0,
          display: "flex", alignItems: "center", justifyContent: "center",
          zIndex: 15,
          background: "rgba(15,14,12,0.55)",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          animation: "doneFadeIn 0.6s ease forwards",
        }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: "0.62rem", letterSpacing: "0.2em", textTransform: "uppercase", color: COLOR, fontFamily: "'DM Mono', monospace", marginBottom: "0.6rem" }}>Complete</div>
            <div style={{ fontSize: "1.4rem", color: "#f0ece4", marginBottom: "0.4rem" }}>Evening routine done.</div>
            <div style={{ fontSize: "0.78rem", color: "#6a665e", fontFamily: "'DM Mono', monospace" }}>Sleep well.</div>
          </div>
        </div>
      )}

      {/* Floating controls — centered horizontally within the fill area (left
          edge to rail). The fill's own right edge sits at railW-6/-7, not the
          bare rail width, so that's the figure to centre against here too. */}
      <div style={{ position: "fixed", bottom: "1.5rem", left: (windowW - (railW - (isMobile ? 6 : 7))) / 2, transform: "translateX(-50%)", display: "flex", alignItems: "center", gap: isMobile ? 7 : 9, zIndex: 20 }}>

        {/* ← prev */}
        <button onClick={onPrev} disabled={index === 0} style={{ ...btnBase, width: 38, height: 38, borderRadius: 6, background: "rgba(15,14,12,0.88)", backdropFilter: "blur(8px)", color: index === 0 ? "#2a2a2a" : "rgba(255,255,255,0.55)", fontSize: "1.1rem", cursor: index === 0 ? "default" : "pointer" }}>‹</button>

        {/* Reset */}
        <button onClick={onReset} style={{ ...btnBase, padding: "0.42rem 0.85rem", borderRadius: 6, background: "rgba(15,14,12,0.88)", backdropFilter: "blur(8px)", color: "rgba(255,255,255,0.45)", fontSize: "0.62rem", fontFamily: "'DM Mono', monospace", letterSpacing: "0.1em" }}>RESET</button>

        {/* Play / Pause — primary action, slightly more prominent */}
        <button onClick={onPlayPause} disabled={primaryInert} style={{ ...btnBase, padding: isMobile ? "0.48rem 1.2rem" : "0.52rem 1.6rem", borderRadius: 6, border: `1px solid ${phase === "done" ? "rgba(255,255,255,0.08)" : unpicked ? `${COLOR}44` : COLOR}`, background: phase === "done" ? "rgba(15,14,12,0.7)" : unpicked ? "rgba(15,14,12,0.88)" : `${COLOR}28`, backdropFilter: "blur(8px)", color: phase === "done" ? "#2a2a2a" : unpicked ? `${COLOR}88` : COLOR, fontSize: "0.7rem", fontFamily: "'DM Mono', monospace", letterSpacing: "0.14em", fontWeight: 500, cursor: primaryInert ? "default" : "pointer" }}>
          {primaryLabel}
        </button>

        {/* → next */}
        <button onClick={onNext} disabled={index >= exercises.length - 1} style={{ ...btnBase, width: 38, height: 38, borderRadius: 6, background: "rgba(15,14,12,0.88)", backdropFilter: "blur(8px)", color: index >= exercises.length - 1 ? "#2a2a2a" : "rgba(255,255,255,0.55)", fontSize: "1.1rem", cursor: index >= exercises.length - 1 ? "default" : "pointer" }}>›</button>

        {/* Sound toggle */}
        <button onClick={toggleMuted} style={{ ...btnBase, width: 38, height: 38, borderRadius: 6, background: "rgba(15,14,12,0.88)", backdropFilter: "blur(8px)", border: `1px solid ${muted ? "rgba(255,255,255,0.15)" : COLOR + "44"}`, position: "relative" }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" style={{ opacity: muted ? 0.25 : 0.7 }}>
            <path d="M8 1.5C8 1.5 5 4 5 6v3l-1.5 1.5V11.5h9V10.5L11 9V6c0-2-3-4.5-3-4.5z" stroke={muted ? "rgba(255,255,255,0.5)" : COLOR} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M6.5 11.5c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5" stroke={muted ? "rgba(255,255,255,0.5)" : COLOR} strokeWidth="1.2" strokeLinecap="round" />
            {muted && <line x1="2" y1="2" x2="14" y2="14" stroke="rgba(255,255,255,0.5)" strokeWidth="1.2" strokeLinecap="round" />}
          </svg>
        </button>
      </div>
    </div>
  );
}
