import { useState, useEffect, useRef } from "react";
import { computeSectionColors, getActivePreset, patchPreset, nextId, DEFAULT_CONFIG, isChoiceCard, resolveExercise, isVariableCard, variableMax, VARIABLE_MIN, VARIABLE_MAX, hasUnevenSides, sideLengths, sideNames } from "./dataStore";
import PresetBar from "./PresetBar";
import VersionStamp from "./VersionStamp";
import SyncPanel from "./SyncPanel";

const FONT = "'DM Mono', monospace";
const noteStyle = { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, color: "#f0ece4", fontFamily: FONT, fontSize: "0.78rem", padding: "0.4rem 0.6rem", width: "100%", outline: "none", minHeight: 56, resize: "vertical", lineHeight: 1.5 };
const inputStyle = { background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, color: "#f0ece4", fontFamily: FONT, fontSize: "0.78rem", padding: "0.4rem 0.6rem", width: "100%", outline: "none" };
const btnSmall = { border: "1px solid rgba(255,255,255,0.15)", background: "transparent", borderRadius: 6, color: "rgba(255,255,255,0.5)", fontFamily: FONT, fontSize: "0.6rem", letterSpacing: "0.08em", cursor: "pointer", padding: "0.3rem 0.55rem" };
const btnDanger = { ...btnSmall, borderColor: "rgba(200,80,80,0.4)", color: "#c85050" };

export default function EveningBuilder({ store, setStore, sync, onBack }) {
  const active = getActivePreset(store);
  const [evening, setEvening] = useState(active);
  const [expandedCard, setExpandedCard] = useState(null);
  const [showSections, setShowSections] = useState(false);
  const [showResetMenu, setShowResetMenu] = useState(false);
  const resetRef = useRef(null);

  useEffect(() => {
    if (!showResetMenu) return;
    const handler = (e) => {
      if (resetRef.current && !resetRef.current.contains(e.target)) setShowResetMenu(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showResetMenu]);

  const handleReset = (scope) => {
    const defaults = DEFAULT_CONFIG.evening;
    const messages = {
      sectionColors: "Reset section colors to defaults? (Names will be kept)",
      sectionsFull: "Reset ALL sections (names, colors, count) to defaults?",
      exercises: "Reset all exercises to defaults?",
      settings: "Reset settings (switch-sides time, transition time, wait for tap) to defaults?",
      everything: "Reset ENTIRE evening config to defaults?",
    };
    if (!window.confirm(messages[scope])) return;
    setShowResetMenu(false);
    setExpandedCard(null);
    if (scope === "sectionColors") {
      setEvening(prev => ({
        ...prev,
        sections: prev.sections.map((sec, i) => ({
          ...sec,
          color: defaults.sections[i]?.color ?? sec.color,
        })),
      }));
    } else if (scope === "sectionsFull") {
      setEvening(prev => {
        const newSections = structuredClone(defaults.sections);
        const validNames = new Set(newSections.map(s => s.name));
        const fallback = newSections[0]?.name || "Standing";
        const exercises = prev.exercises.map(ex =>
          validNames.has(ex.section) ? ex : { ...ex, section: fallback }
        );
        return { ...prev, sections: newSections, exercises };
      });
    } else if (scope === "exercises") {
      setEvening(prev => ({ ...prev, exercises: structuredClone(defaults.exercises) }));
    } else if (scope === "settings") {
      setEvening(prev => ({ ...prev, switchBuffer: defaults.switchBuffer, transitionTime: defaults.transitionTime, tapToStart: defaults.tapToStart, muted: defaults.muted ?? false }));
    } else if (scope === "everything") {
      setEvening(structuredClone(defaults));
    }
  };

  // Auto-save. The write targets the preset this builder opened on, captured
  // at mount: switching preset remounts the builder, and a debounce still in
  // flight must not land in whichever routine was picked next.
  const editingId = useRef(store.activeId);
  const draftRef = useRef(evening);
  draftRef.current = evening;
  useEffect(() => {
    const t = setTimeout(() => setStore(s => patchPreset(s, editingId.current, draftRef.current)), 300);
    return () => clearTimeout(t);
  }, [evening]);

  // Leaving the builder — going back, or switching preset — cancels that
  // pending timeout, so the last keystrokes are flushed on the way out
  // instead of being lost with it.
  useEffect(() => () => setStore(s => patchPreset(s, editingId.current, draftRef.current)), []);

  const updateExercise = (id, patch) => {
    setEvening(prev => ({
      ...prev,
      exercises: prev.exercises.map(ex => ex.id === id ? { ...ex, ...patch } : ex),
    }));
  };

  const moveExercise = (fromIndex, dir) => {
    const to = fromIndex + dir;
    if (to < 0 || to >= evening.exercises.length) return;
    const next = [...evening.exercises];
    [next[fromIndex], next[to]] = [next[to], next[fromIndex]];
    setEvening(prev => ({ ...prev, exercises: next }));
  };

  const addExercise = () => {
    const id = nextId(evening.exercises.map(e => e.id));
    const section = evening.sections[0]?.name || "Standing";
    const newEx = { id, section, title: "New Exercise", timing: "60 sec", duration: 60, steps: ["Step 1"] };
    setEvening(prev => ({ ...prev, exercises: [...prev.exercises, newEx] }));
    setExpandedCard(id);
  };

  const deleteExercise = (id) => {
    setEvening(prev => ({ ...prev, exercises: prev.exercises.filter(ex => ex.id !== id) }));
    if (expandedCard === id) setExpandedCard(null);
  };

  const updateSection = (idx, patch) => {
    setEvening(prev => {
      const sections = prev.sections.map((s, i) => i === idx ? { ...s, ...patch } : s);
      let exercises = prev.exercises;
      if (patch.name && prev.sections[idx].name !== patch.name) {
        const oldName = prev.sections[idx].name;
        exercises = exercises.map(ex => ex.section === oldName ? { ...ex, section: patch.name } : ex);
      }
      return { ...prev, sections, exercises };
    });
  };

  const addSection = () => {
    setEvening(prev => ({ ...prev, sections: [...prev.sections, { name: "New Section", color: "#888888" }] }));
  };

  const deleteSection = (idx) => {
    const name = evening.sections[idx].name;
    const usedBy = evening.exercises.filter(ex => ex.section === name).length;
    if (usedBy > 0) return; // blocked
    setEvening(prev => ({ ...prev, sections: prev.sections.filter((_, i) => i !== idx) }));
  };

  return (
    <div style={{ position: "relative", height: "100%", background: "#0f0e0c", overflow: "auto", fontFamily: FONT, color: "#f0ece4", WebkitOverflowScrolling: "touch" }}>
      {/* Header */}
      <div style={{ position: "sticky", top: 0, zIndex: 20, background: "rgba(15,14,12,0.95)", backdropFilter: "blur(8px)", borderBottom: "1px solid rgba(255,255,255,0.08)", padding: "0.7rem 1rem", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.7rem" }}>
          <button onClick={onBack} style={{ ...btnSmall, fontSize: "0.75rem", padding: "0.25rem 0.5rem" }}>‹</button>
          <span style={{ fontSize: "0.65rem", letterSpacing: "0.15em", textTransform: "uppercase", color: "rgba(255,255,255,0.5)" }}>EveningFlow Builder</span>
        </div>
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <div ref={resetRef} style={{ position: "relative" }}>
            <button onClick={() => setShowResetMenu(s => !s)} style={btnSmall}>RESET</button>
            {showResetMenu && (
              <div style={{ position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 30, background: "rgba(15,14,12,0.97)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "0.3rem 0", minWidth: 200, backdropFilter: "blur(8px)", boxShadow: "0 8px 24px rgba(0,0,0,0.5)" }}>
                {[
                  { scope: "sectionColors", label: "Section colors" },
                  { scope: "sectionsFull", label: "Sections (full reset)" },
                  { scope: "exercises", label: "Exercises" },
                  { scope: "settings", label: "Settings" },
                  { scope: "everything", label: "Reset everything" },
                ].map(opt => (
                  <button key={opt.scope} onClick={() => handleReset(opt.scope)} style={{ display: "block", width: "100%", textAlign: "left", padding: "0.45rem 0.75rem", border: "none", background: "transparent", cursor: "pointer", fontFamily: FONT, fontSize: "0.62rem", letterSpacing: "0.06em", color: opt.scope === "everything" ? "#c85050" : "rgba(255,255,255,0.6)" }}
                    onMouseEnter={e => e.target.style.background = "rgba(255,255,255,0.06)"}
                    onMouseLeave={e => e.target.style.background = "transparent"}
                  >{opt.label}</button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <PresetBar kind="evening" store={store} setStore={setStore} />

      <div style={{ padding: "1rem", maxWidth: 600, margin: "0 auto" }}>

        {/* Sections */}
        <div style={{ marginBottom: "1.2rem" }}>
          <button onClick={() => setShowSections(s => !s)} style={{ ...btnSmall, width: "100%", display: "flex", justifyContent: "space-between", padding: "0.5rem 0.7rem", marginBottom: showSections ? "0.6rem" : 0 }}>
            <span>SECTIONS ({evening.sections.length})</span>
            <span>{showSections ? "▾" : "▸"}</span>
          </button>
          {showSections && (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
              {evening.sections.map((sec, i) => {
                const usedBy = evening.exercises.filter(ex => ex.section === sec.name).length;
                return (
                  <div key={i} style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                    <div style={{ width: 14, height: 14, borderRadius: 3, background: sec.color, flexShrink: 0 }} />
                    <input value={sec.name} onChange={e => updateSection(i, { name: e.target.value })} style={{ ...inputStyle, flex: 1 }} />
                    <input value={sec.color} onChange={e => updateSection(i, { color: e.target.value })} style={{ ...inputStyle, width: 80 }} />
                    <button onClick={() => deleteSection(i)} disabled={usedBy > 0} title={usedBy > 0 ? `Used by ${usedBy} exercise(s)` : "Delete"} style={{ ...btnDanger, opacity: usedBy > 0 ? 0.3 : 1, cursor: usedBy > 0 ? "default" : "pointer", padding: "0.25rem 0.4rem" }}>✕</button>
                  </div>
                );
              })}
              <button onClick={addSection} style={{ ...btnSmall, alignSelf: "flex-start", marginTop: "0.2rem" }}>+ ADD SECTION</button>
            </div>
          )}
        </div>

        {/* Global Settings */}
        <div style={{ marginBottom: "1.2rem", display: "flex", gap: "1.2rem", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontSize: "0.58rem", letterSpacing: "0.12em", color: "#555", marginBottom: "0.3rem" }}>SWITCH-SIDES TIME</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="range" min={4} max={45} step={1} value={evening.switchBuffer} onChange={e => setEvening(prev => ({ ...prev, switchBuffer: Number(e.target.value) }))} style={{ flex: 1, accentColor: evening.sections[0]?.color || "#c4956a" }} />
              <span style={{ fontSize: "0.7rem", color: evening.sections[0]?.color || "#c4956a", minWidth: 24 }}>{evening.switchBuffer}s</span>
            </div>
          </div>
          {/* Only used when cards run on by themselves — with wait-for-tap
              on, the tap replaces the gap with a short count-in. */}
          <div style={{ flex: 1, minWidth: 180, opacity: evening.tapToStart ? 0.35 : 1, transition: "opacity 0.15s" }}>
            <div style={{ fontSize: "0.58rem", letterSpacing: "0.12em", color: "#555", marginBottom: "0.3rem" }}>TRANSITION TIME{evening.tapToStart ? " — UNUSED WITH WAIT FOR TAP" : ""}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="range" min={5} max={90} step={1} value={evening.transitionTime} onChange={e => setEvening(prev => ({ ...prev, transitionTime: Number(e.target.value) }))} style={{ flex: 1, accentColor: evening.sections[0]?.color || "#c4956a" }} />
              <span style={{ fontSize: "0.7rem", color: evening.sections[0]?.color || "#c4956a", minWidth: 24 }}>{evening.transitionTime}s</span>
            </div>
          </div>
        </div>
        <label style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem", cursor: "pointer", marginBottom: "1.2rem" }}>
          <input type="checkbox" checked={!!evening.tapToStart} onChange={e => setEvening(prev => ({ ...prev, tapToStart: e.target.checked }))} style={{ accentColor: evening.sections[0]?.color || "#c4956a", marginTop: 2 }} />
          <span>
            <span style={{ display: "block", fontSize: "0.58rem", letterSpacing: "0.12em", color: "#999" }}>WAIT FOR TAP BEFORE EACH CARD</span>
            <span style={{ display: "block", fontSize: "0.58rem", color: "#555", marginTop: "0.2rem", lineHeight: 1.5 }}>Each card holds until you tap the screen, then counts 3-2-1. Choice cards always wait.</span>
          </span>
        </label>

        {/* Card List */}
        <div style={{ fontSize: "0.58rem", letterSpacing: "0.12em", color: "#555", marginBottom: "0.5rem" }}>EXERCISES ({evening.exercises.length})</div>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
          {evening.exercises.map((ex, i) => {
            const colors = computeSectionColors((evening.sections.find(s => s.name === ex.section) || { color: "#888" }).color);
            const isExpanded = expandedCard === ex.id;
            return (
              <div key={ex.id} style={{ border: `1px solid ${isExpanded ? colors.color + "44" : "rgba(255,255,255,0.08)"}`, borderRadius: 8, overflow: isExpanded ? "visible" : "hidden", background: isExpanded ? "rgba(255,255,255,0.02)" : "transparent", position: isExpanded ? "relative" : "static", zIndex: isExpanded ? 10 : "auto" }}>
                {/* Collapsed row */}
                <div onClick={() => setExpandedCard(isExpanded ? null : ex.id)} style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.5rem 0.65rem", cursor: "pointer" }}>
                  <div style={{ width: 10, height: 10, borderRadius: 2, background: colors.color, flexShrink: 0 }} />
                  <span style={{ flex: 1, fontSize: "0.76rem", color: "#f0ece4", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.title}</span>
                  {isChoiceCard(ex)
                    ? <span style={{ fontSize: "0.52rem", letterSpacing: "0.08em", color: colors.color, border: `1px solid ${colors.color}44`, borderRadius: 3, padding: "0.08rem 0.3rem" }}>{ex.options.length}×</span>
                    : ex.bilateral && <span style={{ fontSize: "0.52rem", letterSpacing: "0.08em", color: colors.color, border: `1px solid ${colors.color}44`, borderRadius: 3, padding: "0.08rem 0.3rem" }}>B</span>}
                  {isVariableCard(ex) && <span style={{ fontSize: "0.52rem", letterSpacing: "0.08em", color: colors.color, border: `1px solid ${colors.color}44`, borderRadius: 3, padding: "0.08rem 0.3rem" }}>VAR</span>}
                  <span style={{ fontSize: "0.6rem", color: "#555", whiteSpace: "nowrap" }}>{durationLabel(ex)}</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button onClick={e => { e.stopPropagation(); moveExercise(i, -1); }} disabled={i === 0} style={{ ...btnSmall, padding: "0.35rem 0.5rem", fontSize: "0.85rem", opacity: i === 0 ? 0.2 : 1 }}>↑</button>
                    <button onClick={e => { e.stopPropagation(); moveExercise(i, 1); }} disabled={i === evening.exercises.length - 1} style={{ ...btnSmall, padding: "0.35rem 0.5rem", fontSize: "0.85rem", opacity: i === evening.exercises.length - 1 ? 0.2 : 1 }}>↓</button>
                  </div>
                  <span style={{ fontSize: "0.7rem", color: "#555", transform: isExpanded ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>▸</span>
                </div>

                {/* Expanded editor */}
                {isExpanded && (
                  <CardEditor
                    ex={ex}
                    sections={evening.sections}
                    onUpdate={patch => updateExercise(ex.id, patch)}
                    onDelete={() => deleteExercise(ex.id)}
                  />
                )}
              </div>
            );
          })}
        </div>

        <button onClick={addExercise} style={{ ...btnSmall, width: "100%", marginTop: "0.6rem", padding: "0.55rem 0", textAlign: "center" }}>+ ADD EXERCISE</button>

        {sync && <SyncPanel sync={sync} />}
        <VersionStamp />
        <div style={{ height: 80 }} />{/* bottom spacer */}
      </div>
    </div>
  );
}

// A choice card's duration is its options' — a range when they differ. A
// variable card's is its default and how far it can go.
function durationLabel(ex) {
  if (isVariableCard(ex)) return `${minutes(ex.duration)}m · up to ${minutes(variableMax(ex))}m`;
  if (!isChoiceCard(ex)) return `${ex.duration}s`;
  const ds = ex.options.map((_, i) => resolveExercise(ex, i).duration);
  const lo = Math.min(...ds), hi = Math.max(...ds);
  return lo === hi ? `${lo}s` : `${lo}–${hi}s`;
}

function CardEditor({ ex, sections, onUpdate, onDelete }) {
  const scrollRef = useRef(null);
  const choice = isChoiceCard(ex);
  const variable = isVariableCard(ex);
  const [openOption, setOpenOption] = useState(0);

  // Both in whole minutes here, which is what the picker on the card steps
  // in. The default can't sit above the maximum, so lowering the maximum
  // pulls the default down with it.
  const toggleVariable = (on) => {
    if (on) {
      const maxDuration = VARIABLE_MAX;
      onUpdate({ variableLength: true, maxDuration, duration: Math.min(maxDuration, Math.max(VARIABLE_MIN, ex.duration)) });
    } else {
      onUpdate({ variableLength: undefined, maxDuration: undefined });
    }
  };
  const setDefaultMinutes = (m) => onUpdate({ duration: Math.min(variableMax(ex), m * 60) });
  const setMaxMinutes = (m) => onUpdate({ maxDuration: m * 60, duration: Math.min(ex.duration, m * 60) });

  // The card's own duration follows its first option. Only the timer here
  // reads the options; a device still on an older build runs the card's own
  // numbers, so they should at least be one of the real moves'.
  const setOptions = (options) => onUpdate({ options, duration: resolveExercise({ ...ex, options }, 0).duration });

  const toggleChoice = (on) => {
    if (on) {
      const base = { duration: ex.duration, bilateral: !!ex.bilateral, timing: ex.timing || "" };
      onUpdate({ options: [
        { ...base, title: ex.title, steps: [...ex.steps] },
        { ...base, title: "Option 2", steps: ["Step 1"] },
      ] });
      setOpenOption(1);
      return;
    }
    if (!window.confirm("Turn this back into a single exercise? Only option 1 is kept.")) return;
    const first = resolveExercise(ex, 0);
    onUpdate({ options: undefined, title: first.title, steps: first.steps, duration: first.duration, bilateral: !!first.bilateral, timing: first.timing || "" });
  };

  const updateOption = (i, patch) => setOptions(ex.options.map((o, oi) => oi === i ? { ...o, ...patch } : o));
  const moveOption = (i, dir) => {
    const to = i + dir;
    if (to < 0 || to >= ex.options.length) return;
    const next = [...ex.options];
    [next[i], next[to]] = [next[to], next[i]];
    setOptions(next);
    if (openOption === i) setOpenOption(to);
  };
  const deleteOption = (i) => {
    if (ex.options.length <= 1) return;
    setOptions(ex.options.filter((_, oi) => oi !== i));
    if (openOption === i) setOpenOption(null);
  };
  const addOption = () => {
    const last = resolveExercise(ex, ex.options.length - 1);
    setOptions([...ex.options, { title: `Option ${ex.options.length + 1}`, steps: ["Step 1"], duration: last.duration, bilateral: !!last.bilateral, timing: last.timing || "" }]);
    setOpenOption(ex.options.length);
  };

  return (
    <div ref={scrollRef} style={{ padding: "0.5rem 0.65rem 0.75rem", borderTop: "1px solid rgba(255,255,255,0.06)", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <div>
        <label style={labelStyle}>{choice ? "Heading" : "Title"}</label>
        <input value={ex.title} onChange={e => onUpdate({ title: e.target.value })} style={inputStyle} />
      </div>
      <div>
        <label style={labelStyle}>Subtitle</label>
        <input value={ex.subtitle || ""} placeholder="Optional — a short line under the title" onChange={e => onUpdate({ subtitle: e.target.value || undefined })} style={inputStyle} />
      </div>
      {variable && (
        <div style={{ display: "flex", gap: "0.8rem" }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Default length — {minutes(ex.duration)} min</label>
            <input type="range" aria-label="Default length in minutes" min={1} max={minutes(variableMax(ex))} step={1} value={minutes(ex.duration)} onChange={e => setDefaultMinutes(Number(e.target.value))} style={{ width: "100%", accentColor: "#c4956a" }} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Max length — {minutes(variableMax(ex))} min</label>
            <input type="range" aria-label="Max length in minutes" min={1} max={VARIABLE_MAX / 60} step={1} value={minutes(variableMax(ex))} onChange={e => setMaxMinutes(Number(e.target.value))} style={{ width: "100%", accentColor: "#c4956a" }} />
          </div>
        </div>
      )}
      {!choice && !variable && (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>{hasUnevenSides(ex) ? "Total (sec)" : "Duration (sec)"}</label>
            <DurationInput value={ex.duration} onChange={val => onUpdate({ duration: val })} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>Timing text</label>
            <input value={ex.timing || ""} onChange={e => onUpdate({ timing: e.target.value })} style={inputStyle} />
          </div>
        </div>
      )}
      <div style={{ display: "flex", gap: "0.5rem", alignItems: "flex-end" }}>
        <div style={{ flex: 1 }}>
          <label style={labelStyle}>Section</label>
          <SectionPicker value={ex.section} sections={sections} onChange={val => onUpdate({ section: val })} />
        </div>
        {!choice && (
          <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", cursor: "pointer", padding: "0.4rem 0" }}>
            <input type="checkbox" checked={!!ex.bilateral} onChange={e => onUpdate({ bilateral: e.target.checked })} />
            <span style={{ fontSize: "0.68rem", color: "#999" }}>Bilateral</span>
          </label>
        )}
      </div>
      {!choice && <SidesControls item={ex} onPatch={onUpdate} max={variable ? variableMax(ex) : null} />}
      {/* One question per card when it comes up: a choice card can't also be
          variable length, so each checkbox only shows while the other is off. */}
      {!variable && (
        <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", cursor: "pointer" }}>
          <input type="checkbox" checked={choice} onChange={e => toggleChoice(e.target.checked)} />
          <span style={{ fontSize: "0.68rem", color: "#999" }}>Choice card — pick one move when it comes up</span>
        </label>
      )}
      {!choice && (
        <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", cursor: "pointer" }}>
          <input type="checkbox" checked={variable} onChange={e => toggleVariable(e.target.checked)} />
          <span style={{ fontSize: "0.68rem", color: "#999" }}>Variable length — choose how long when it comes up</span>
        </label>
      )}

      {choice ? (
        <div>
          <label style={labelStyle}>Options</label>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
            {ex.options.map((opt, i) => {
              const r = resolveExercise(ex, i);
              const open = openOption === i;
              return (
                <div key={i} style={{ border: `1px solid ${open ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.07)"}`, borderRadius: 6 }}>
                  <div onClick={() => setOpenOption(open ? null : i)} style={{ display: "flex", alignItems: "center", gap: "0.4rem", padding: "0.4rem 0.5rem", cursor: "pointer" }}>
                    <span style={{ fontSize: "0.6rem", color: "#444", minWidth: 12, textAlign: "right" }}>{i + 1}</span>
                    <span style={{ flex: 1, fontSize: "0.72rem", color: "#f0ece4", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{opt.title}</span>
                    {r.bilateral && <span style={{ fontSize: "0.52rem", color: "#999", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 3, padding: "0.05rem 0.25rem" }}>B</span>}
                    <span style={{ fontSize: "0.6rem", color: "#555" }}>{r.duration}s</span>
                    <button onClick={e => { e.stopPropagation(); moveOption(i, -1); }} disabled={i === 0} style={{ ...btnSmall, padding: "0.3rem 0.4rem", fontSize: "0.75rem", opacity: i === 0 ? 0.2 : 1 }}>↑</button>
                    <button onClick={e => { e.stopPropagation(); moveOption(i, 1); }} disabled={i === ex.options.length - 1} style={{ ...btnSmall, padding: "0.3rem 0.4rem", fontSize: "0.75rem", opacity: i === ex.options.length - 1 ? 0.2 : 1 }}>↓</button>
                    <button onClick={e => { e.stopPropagation(); deleteOption(i); }} disabled={ex.options.length <= 1} title={ex.options.length <= 1 ? "A choice card needs at least one option" : "Delete option"} style={{ ...btnDanger, padding: "0.3rem 0.4rem", fontSize: "0.75rem", opacity: ex.options.length <= 1 ? 0.3 : 1 }}>✕</button>
                  </div>
                  {open && (
                    <div style={{ padding: "0.2rem 0.5rem 0.55rem", display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                      <div>
                        <label style={labelStyle}>Title</label>
                        <input value={opt.title} onChange={e => updateOption(i, { title: e.target.value })} style={inputStyle} />
                      </div>
                      {/* The option's own text only: left empty, the card's
                          shows through, which the placeholder says. */}
                      <div>
                        <label style={labelStyle}>Subtitle</label>
                        <input value={opt.subtitle || ""} placeholder={ex.subtitle ? `Uses the card's: ${ex.subtitle}` : "Optional"} onChange={e => updateOption(i, { subtitle: e.target.value || undefined })} style={inputStyle} />
                      </div>
                      <div style={{ display: "flex", gap: "0.5rem" }}>
                        <div style={{ flex: 1 }}>
                          <label style={labelStyle}>Duration (sec)</label>
                          <DurationInput value={r.duration} onChange={val => updateOption(i, { duration: val })} />
                        </div>
                        <div style={{ flex: 1 }}>
                          <label style={labelStyle}>Timing text</label>
                          <input value={r.timing || ""} onChange={e => updateOption(i, { timing: e.target.value })} style={inputStyle} />
                        </div>
                      </div>
                      <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", cursor: "pointer" }}>
                        <input type="checkbox" checked={!!r.bilateral} onChange={e => updateOption(i, { bilateral: e.target.checked })} />
                        <span style={{ fontSize: "0.68rem", color: "#999" }}>Bilateral</span>
                      </label>
                      <SidesControls item={r} onPatch={patch => updateOption(i, patch)} max={null} />
                      <div>
                        <label style={labelStyle}>Steps</label>
                        <StepList steps={r.steps} onChange={steps => updateOption(i, { steps })} />
                      </div>
                      <div>
                        <label style={labelStyle}>Note</label>
                        <textarea value={opt.note || ""} placeholder={ex.note ? `Uses the card's: ${ex.note}` : "Optional — a tip shown after the steps"} onChange={e => updateOption(i, { note: e.target.value || undefined })} style={noteStyle} />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <button onClick={addOption} style={{ ...btnSmall, marginTop: "0.4rem" }}>+ OPTION</button>
        </div>
      ) : (
        <div>
          <label style={labelStyle}>Steps</label>
          <StepList steps={ex.steps} onChange={steps => onUpdate({ steps })} />
        </div>
      )}
      <div>
        <label style={labelStyle}>{choice ? "Note (for every option)" : "Note"}</label>
        <textarea value={ex.note || ""} placeholder="Optional — a tip shown after the steps" onChange={e => onUpdate({ note: e.target.value || undefined })} style={noteStyle} />
      </div>

      <button onClick={onDelete} style={{ ...btnDanger, alignSelf: "flex-start", marginTop: "0.3rem" }}>DELETE EXERCISE</button>
    </div>
  );
}

// A bilateral card's extras: an uneven split, and names for the two sides.
// The side fields show what each side comes to at the card's current length,
// and editing one sets the total to their sum — clamped to the slider range
// on a variable card (`max` set), whose − / + then keep this proportion.
const SIDE_NAME_PRESETS = { "": null, "Right,Left": ["Right", "Left"], "Left,Right": ["Left", "Right"] };

function SidesControls({ item, onPatch, max }) {
  if (!item.bilateral) return null;
  const uneven = hasUnevenSides(item);
  const names = sideNames(item);
  const [n1, n2] = names ?? ["Side 1", "Side 2"];
  const [a, b] = sideLengths(item);
  const namesKey = names ? names.join(",") : "";
  const setSide = (i, v) => {
    const sides = i === 0 ? [v, b] : [a, v];
    const total = sides[0] + sides[1];
    onPatch({ sides, duration: max ? Math.min(max, Math.max(VARIABLE_MIN, total)) : total });
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem", padding: "0.45rem 0.55rem", border: "1px solid rgba(255,255,255,0.06)", borderRadius: 6 }}>
      <div style={{ display: "flex", gap: "0.9rem", alignItems: "center", flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", cursor: "pointer" }}>
          <input type="checkbox" checked={uneven} onChange={e => onPatch({ sides: e.target.checked ? [a, b] : undefined })} />
          <span style={{ fontSize: "0.68rem", color: "#999" }}>Different length per side</span>
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
          <span style={{ fontSize: "0.58rem", letterSpacing: "0.1em", color: "#555", textTransform: "uppercase" }}>Names</span>
          <select aria-label="Side names" value={namesKey} onChange={e => onPatch({ sideNames: SIDE_NAME_PRESETS[e.target.value] ?? undefined })} style={{ ...inputStyle, width: "auto", padding: "0.3rem 0.45rem" }}>
            <option value="">Side 1 / Side 2</option>
            <option value="Right,Left">Right, then Left</option>
            <option value="Left,Right">Left, then Right</option>
            {names && !(namesKey in SIDE_NAME_PRESETS) && <option value={namesKey}>{n1}, then {n2}</option>}
          </select>
        </label>
      </div>
      {uneven && (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>{n1} (sec)</label>
            <DurationInput value={a} onChange={v => setSide(0, v)} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle}>{n2} (sec)</label>
            <DurationInput value={b} onChange={v => setSide(1, v)} />
          </div>
        </div>
      )}
    </div>
  );
}

// Shared by a plain card and each option of a choice card.
function StepList({ steps, onChange }) {
  const update = (i, value) => onChange(steps.map((st, si) => si === i ? value : st));
  const remove = (i) => onChange(steps.filter((_, si) => si !== i));
  const move = (i, dir) => {
    const to = i + dir;
    if (to < 0 || to >= steps.length) return;
    const next = [...steps];
    [next[i], next[to]] = [next[to], next[i]];
    onChange(next);
  };
  return (
    <>
      {steps.map((step, si) => (
        <div key={si} style={{ display: "flex", gap: "0.3rem", alignItems: "center", marginBottom: "0.3rem" }}>
          <span style={{ fontSize: "0.6rem", color: "#444", minWidth: 16, textAlign: "right" }}>{si + 1}</span>
          <input value={step} onChange={e => update(si, e.target.value)} onFocus={e => e.target.scrollIntoView({ behavior: "smooth", block: "nearest" })} style={{ ...inputStyle, flex: 1 }} />
          <button onClick={() => move(si, -1)} disabled={si === 0} style={{ ...btnSmall, padding: "0.3rem 0.4rem", fontSize: "0.75rem", opacity: si === 0 ? 0.2 : 1 }}>↑</button>
          <button onClick={() => move(si, 1)} disabled={si === steps.length - 1} style={{ ...btnSmall, padding: "0.3rem 0.4rem", fontSize: "0.75rem", opacity: si === steps.length - 1 ? 0.2 : 1 }}>↓</button>
          <button onClick={() => remove(si)} style={{ ...btnDanger, padding: "0.3rem 0.4rem", fontSize: "0.75rem" }}>✕</button>
        </div>
      ))}
      <button onClick={() => onChange([...steps, "New step"])} style={{ ...btnSmall, marginTop: "0.15rem" }}>+ STEP</button>
    </>
  );
}

function SectionPicker({ value, sections, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);
  const current = sections.find(s => s.name === value);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button onClick={() => setOpen(o => !o)} style={{ ...inputStyle, display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", textAlign: "left" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          {current && <div style={{ width: 10, height: 10, borderRadius: 2, background: current.color, flexShrink: 0 }} />}
          <span>{value}</span>
        </div>
        <span style={{ fontSize: "0.6rem", color: "#555", transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s" }}>▾</span>
      </button>
      {open && (
        <div style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 30, background: "rgba(15,14,12,0.97)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 6, padding: "0.25rem 0", backdropFilter: "blur(8px)", boxShadow: "0 8px 24px rgba(0,0,0,0.5)" }}>
          {sections.map(s => (
            <button key={s.name} onClick={() => { onChange(s.name); setOpen(false); }} style={{ display: "flex", alignItems: "center", gap: "0.5rem", width: "100%", textAlign: "left", padding: "0.45rem 0.6rem", border: "none", background: s.name === value ? "rgba(255,255,255,0.08)" : "transparent", cursor: "pointer", fontFamily: FONT, fontSize: "0.78rem", color: "#f0ece4" }}
              onMouseEnter={e => { if (s.name !== value) e.target.style.background = "rgba(255,255,255,0.05)"; }}
              onMouseLeave={e => { if (s.name !== value) e.target.style.background = "transparent"; }}
            >
              <div style={{ width: 10, height: 10, borderRadius: 2, background: s.color, flexShrink: 0 }} />
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DurationInput({ value, onChange }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  return (
    <input
      type="text"
      inputMode="numeric"
      value={draft}
      onChange={e => setDraft(e.target.value.replace(/[^0-9]/g, ""))}
      onBlur={() => { const n = Math.max(1, Number(draft) || 1); setDraft(String(n)); onChange(n); }}
      style={inputStyle}
    />
  );
}

// Whole minutes for the variable-length sliders; a default imported as 90s
// shows as 2 and becomes 120s only if the slider is moved.
const minutes = (secs) => Math.max(1, Math.round(secs / 60));

const labelStyle = { display: "block", fontSize: "0.55rem", letterSpacing: "0.1em", color: "#555", marginBottom: "0.2rem", textTransform: "uppercase" };
