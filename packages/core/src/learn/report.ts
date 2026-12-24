/**
 * The learner report (Phase 9c): lessons, achievements and the open project on one page, which the
 * app prints to a PDF. Everything the learner typed is escaped; the page loads nothing from outside.
 */
import { LESSONS } from './catalog.js';
import { ACHIEVEMENTS, type LearningProgress } from './progress.js';

export interface ReportProject {
  name: string;
  board: string;
  blocks: number;
  /** Parts on the workbench, as named there ("Red LED 1"). */
  parts: string[];
  wires: number;
  /** What the circuit check and the code generator found. */
  problems: string[];
  code: string;
  language: string;
}

export interface ReportInput {
  learner: string;
  date: Date;
  progress: LearningProgress;
  project?: ReportProject | undefined;
  /** The circuit diagram, already drawn by the app (trusted markup). */
  diagramSvg?: string | undefined;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export function reportHtml({ learner, date, progress, project, diagramSvg }: ReportInput): string {
  const lessons = LESSONS.map((l) => {
    const r = progress.lessons[l.id];
    const state = r?.completedAt ? `Completed ${day(r.completedAt)}` : r ? `${r.done.length} of ${l.steps.length} steps` : 'Not started';
    return `<tr><td>${esc(l.title)}</td><td>${l.level === 'starter' ? 'Starter' : 'Next steps'}</td><td class="${r?.completedAt ? 'ok' : ''}">${esc(state)}</td></tr>`;
  }).join('');
  const done = LESSONS.filter((l) => progress.lessons[l.id]?.completedAt).length;
  const earned = ACHIEVEMENTS.filter((a) => progress.achievements[a.id]);
  const achievements = earned.length
    ? `<ul class="badges">${earned.map((a) => `<li><b>${esc(a.title)}</b><span>${esc(a.text)}</span><i>${esc(day(progress.achievements[a.id]!))}</i></li>`).join('')}</ul>`
    : '<p class="muted">No achievements yet.</p>';
  const projectPart = project
    ? `<h2>Project: ${esc(project.name)}</h2>
<table class="facts"><tr><th>Board</th><td>${esc(project.board)}</td></tr>
<tr><th>Blocks</th><td>${project.blocks}</td></tr>
<tr><th>Workbench</th><td>${project.parts.length ? `${esc(project.parts.join(', '))}; ${project.wires} wire${project.wires === 1 ? '' : 's'}` : 'Nothing built yet'}</td></tr>
<tr><th>Checks</th><td>${project.problems.length ? `<ul>${project.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : 'No problems found'}</td></tr></table>
${diagramSvg ? `<h3>Circuit diagram</h3><div class="diagram">${diagramSvg}</div>` : ''}
<h3>Program (${esc(project.language)})</h3><pre>${esc(project.code)}</pre>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>Learning report</title>
<style>
body{font:11pt/1.45 'Nunito','Segoe UI',Arial,sans-serif;color:#1c2333;margin:0}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #e50914;padding-bottom:6px;margin-bottom:14px}
h1{font-size:20pt;margin:0}h1 span{color:#e50914}h2{font-size:14pt;margin:18px 0 6px}h3{font-size:11.5pt;margin:12px 0 4px}
.who{text-align:right;color:#444e66}.who b{display:block;font-size:13pt;color:#1c2333}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:4px 6px;border-bottom:1px solid #dde3ec;vertical-align:top}th{color:#444e66;width:22%}
td.ok{color:#188a53;font-weight:700}.muted{color:#6b7590}
.badges{list-style:none;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:6px}.badges li{border:1px solid #dde3ec;border-radius:8px;padding:6px 8px}
.badges b{display:block}.badges span{color:#444e66;font-size:9.5pt}.badges i{display:block;color:#6b7590;font-size:9pt}
pre{font:8.5pt/1.35 'JetBrains Mono',Consolas,monospace;background:#f5f7fb;border:1px solid #dde3ec;border-radius:6px;padding:8px;white-space:pre-wrap}
.diagram svg{max-width:100%;height:auto}
.sch-wire{stroke:#1c2333;stroke-width:2;fill:none}.sch-wire.thin{stroke-width:1.3}.sch-body{stroke:#1c2333;stroke-width:2;fill:#fff}.sch-gap{fill:#fff}
.sch-dot{fill:#fff;stroke:#1c2333;stroke-width:2}.sch-label{font-size:11px;fill:#444e66}.sch-note{font-size:12px;font-weight:800;fill:#1c2333}.sch-warn{font-size:11px;font-weight:800;fill:#d1242f}
.sch-legs{font-size:12px;fill:#444e66}.sch-tag rect{fill:#f5f7fb;stroke:#c7cfdb;stroke-width:1.5}.sch-tag.pin rect{fill:#fde8e7;stroke:#e50914}.sch-tag text{font-size:12px;font-weight:800;fill:#1c2333}
footer{margin-top:18px;color:#6b7590;font-size:8.5pt}
</style></head><body>
<header><h1><span>Tariro</span> Studio · Learning report</h1><div class="who"><b>${esc(learner.trim() || 'Learner')}</b>${esc(date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }))}</div></header>
<h2>Lessons: ${done} of ${LESSONS.length} completed</h2>
<table><tr><th>Lesson</th><th>Level</th><th>Progress</th></tr>${lessons}</table>
<h2>Achievements: ${earned.length} of ${ACHIEVEMENTS.length}</h2>${achievements}
${projectPart}
<footer>Made with Tariro Studio on this computer. Progress is kept on the computer where the lessons were done.</footer>
</body></html>`;
}
