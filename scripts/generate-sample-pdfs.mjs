import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

async function buildQuestionPaper() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const W = 595; // A4 width in pt
  const H = 842; // A4 height in pt
  const ink = rgb(0.11, 0.12, 0.15);
  const muted = rgb(0.36, 0.38, 0.43);
  const accent = rgb(0.247, 0.318, 0.71);
  const border = rgb(0.84, 0.86, 0.9);
  const boxBg = rgb(0.972, 0.976, 0.988);

  const drawHeader = (page, pageNum, total, subjectTitle, sectionTitle, scheme) => {
    page.drawRectangle({ x: 0, y: H - 68, width: W, height: 68, color: boxBg });
    page.drawLine({ start: { x: 0, y: H - 68 }, end: { x: W, y: H - 68 }, thickness: 1, color: border });
    page.drawText('JEE MINI MOCK PAPER - 2026 (SAMPLE FOR PDF2CBT)', { x: 42, y: H - 28, size: 9, font: bold, color: accent });
    page.drawText(`${subjectTitle}  |  ${sectionTitle}`, { x: 42, y: H - 48, size: 13, font: bold, color: ink });
    page.drawText(scheme, { x: 410, y: H - 48, size: 9.5, font: mono, color: muted });
    page.drawLine({ start: { x: 42, y: 42 }, end: { x: W - 42, y: 42 }, thickness: 0.7, color: border });
    page.drawText(`Page ${pageNum} of ${total}   •   Generated offline for pdf2cbt cropping studio`, { x: 42, y: 26, size: 8.5, font, color: muted });
  };

  // === PAGE 1: PHYSICS ===
  const p1 = doc.addPage([W, H]);
  drawHeader(p1, 1, 3, 'PART I: PHYSICS', 'Physics Section 1', '+4 / -1 | MSQ +4/+1/-2');

  // Q1 (MCQ) with crisp incline diagram
  p1.drawText('Q.1  A block of mass m = 2 kg is released from rest at the top of a smooth fixed', { x: 48, y: 726, size: 11.5, font: bold, color: ink });
  p1.drawText('inclined plane of angle 30 deg and vertical height h = 5 m. Taking g = 10 m/s^2,', { x: 75, y: 708, size: 11.2, font, color: ink });
  p1.drawText('the speed of the block when it reaches the bottom of the incline is:', { x: 75, y: 690, size: 11.2, font, color: ink });

  // Vector incline plane diagram
  p1.drawRectangle({ x: 360, y: 586, width: 175, height: 88, borderColor: border, borderWidth: 0.9, color: rgb(0.99, 0.99, 1) });
  p1.drawLine({ start: { x: 382, y: 604 }, end: { x: 514, y: 604 }, thickness: 1.4, color: ink });
  p1.drawLine({ start: { x: 382, y: 604 }, end: { x: 514, y: 658 }, thickness: 1.4, color: accent });
  p1.drawLine({ start: { x: 514, y: 604 }, end: { x: 514, y: 658 }, thickness: 1.2, color: ink });
  p1.drawRectangle({ x: 468, y: 643, width: 22, height: 14, color: rgb(0.88, 0.91, 1), borderColor: accent, borderWidth: 1.1 });
  p1.drawText('m = 2 kg', { x: 454, y: 662, size: 7.5, font: mono, color: accent });
  p1.drawText('h = 5 m', { x: 480, y: 625, size: 7.5, font: mono, color: muted });
  p1.drawText('30 deg', { x: 406, y: 609, size: 7.5, font: mono, color: muted });

  p1.drawText('(A) 5 m/s', { x: 75, y: 650, size: 11, font, color: ink });
  p1.drawText('(B) 10 m/s', { x: 210, y: 650, size: 11, font, color: ink });
  p1.drawText('(C) 10 sqrt(2) m/s', { x: 75, y: 620, size: 11, font, color: ink });
  p1.drawText('(D) 20 m/s', { x: 210, y: 620, size: 11, font, color: ink });

  p1.drawLine({ start: { x: 48, y: 546 }, end: { x: W - 48, y: 546 }, thickness: 0.6, color: border });

  // Q2 (MSQ) with circuit schematic
  p1.drawText('Q.2  [Multiple Select] For an ideal RC charging circuit connected to a DC source', { x: 48, y: 498, size: 11.5, font: bold, color: ink });
  p1.drawText('of emf E = 12 V with R = 2 kOhm and C = 5 uF (initially uncharged) closed at t = 0,', { x: 75, y: 480, size: 11.2, font, color: ink });
  p1.drawText('which of the following statements is/are CORRECT?', { x: 75, y: 462, size: 11.2, font, color: ink });

  p1.drawRectangle({ x: 356, y: 364, width: 179, height: 82, borderColor: border, borderWidth: 0.9, color: rgb(0.99, 0.99, 1) });
  p1.drawRectangle({ x: 382, y: 382, width: 126, height: 48, borderColor: ink, borderWidth: 1.2 });
  p1.drawRectangle({ x: 422, y: 424, width: 42, height: 12, color: rgb(0.88, 0.91, 1), borderColor: accent, borderWidth: 1.1 });
  p1.drawText('R = 2k', { x: 430, y: 438, size: 7.5, font: mono, color: accent });
  p1.drawText('C = 5 uF', { x: 472, y: 398, size: 7.2, font: mono, color: muted });
  p1.drawText('E = 12V', { x: 387, y: 398, size: 7.2, font: mono, color: muted });

  p1.drawText('(A) Time constant tau = 10 ms', { x: 75, y: 426, size: 10.8, font, color: ink });
  p1.drawText('(B) Initial current at t = 0+ is 6 mA', { x: 75, y: 400, size: 10.8, font, color: ink });
  p1.drawText('(C) Steady-state charge on C is 30 uC', { x: 75, y: 374, size: 10.8, font, color: ink });
  p1.drawText('(D) Energy stored in C at steady state is 360 uJ', { x: 75, y: 348, size: 10.8, font, color: ink });

  // === PAGE 2: CHEMISTRY ===
  const p2 = doc.addPage([W, H]);
  drawHeader(p2, 2, 3, 'PART II: CHEMISTRY', 'Chemistry Section 1', 'MCQ +4/-1 | NAT +4/0');

  p2.drawText('Q.3  Among the following species, identify the one that has a square planar', { x: 48, y: 726, size: 11.5, font: bold, color: ink });
  p2.drawText('molecular geometry according to VSEPR theory (lone pairs on central atom):', { x: 75, y: 708, size: 11.2, font, color: ink });

  p2.drawText('(A) SF4', { x: 75, y: 662, size: 11.2, font, color: ink });
  p2.drawText('(B) XeF4', { x: 250, y: 662, size: 11.2, font, color: ink });
  p2.drawText('(C) CH4', { x: 75, y: 628, size: 11.2, font, color: ink });
  p2.drawText('(D) NH4+', { x: 250, y: 628, size: 11.2, font, color: ink });

  p2.drawLine({ start: { x: 48, y: 564 }, end: { x: W - 48, y: 564 }, thickness: 0.6, color: border });

  p2.drawText('Q.4  [Numerical Value] For a first-order reaction A -> Products, the rate constant', { x: 48, y: 512, size: 11.5, font: bold, color: ink });
  p2.drawText('is k = 0.0693 min^-1. Calculate the time (in minutes) required for 75% of the', { x: 75, y: 494, size: 11.2, font, color: ink });
  p2.drawText('initial reactant concentration [A]0 to be consumed. (Use ln 2 = 0.693)', { x: 75, y: 476, size: 11.2, font, color: ink });
  p2.drawRectangle({ x: 75, y: 424, width: 220, height: 32, borderColor: accent, borderWidth: 1, color: boxBg });
  p2.drawText('Enter integer / decimal answer in min', { x: 88, y: 436, size: 9.5, font: mono, color: muted });

  // === PAGE 3: MATHEMATICS ===
  const p3 = doc.addPage([W, H]);
  drawHeader(p3, 3, 3, 'PART III: MATHEMATICS', 'Mathematics Section 1', 'MCQ +4/-1 | NAT +4/0');

  p3.drawText('Q.5  Evaluate the definite integral  I = integral from 0 to pi/2 of', { x: 48, y: 726, size: 11.5, font: bold, color: ink });
  p3.drawText('[ sin^3(x) / (sin^3(x) + cos^3(x)) ] dx :', { x: 75, y: 706, size: 11.4, font: mono, color: accent });

  p3.drawText('(A) pi / 6', { x: 75, y: 660, size: 11.2, font, color: ink });
  p3.drawText('(B) pi / 3', { x: 250, y: 660, size: 11.2, font, color: ink });
  p3.drawText('(C) pi / 4', { x: 75, y: 626, size: 11.2, font, color: ink });
  p3.drawText('(D) pi / 2', { x: 250, y: 626, size: 11.2, font, color: ink });

  p3.drawLine({ start: { x: 48, y: 564 }, end: { x: W - 48, y: 564 }, thickness: 0.6, color: border });

  p3.drawText('Q.6  [Numerical Value] The area enclosed between the parabola y = x^2 and the', { x: 48, y: 512, size: 11.5, font: bold, color: ink });
  p3.drawText('straight line y = 2x is equal to A sq. units. Find the value of 3A.', { x: 75, y: 494, size: 11.2, font, color: ink });

  // Coordinate plot graphic
  p3.drawRectangle({ x: 358, y: 386, width: 175, height: 90, borderColor: border, borderWidth: 0.9, color: rgb(0.99, 0.99, 1) });
  p3.drawLine({ start: { x: 384, y: 404 }, end: { x: 514, y: 404 }, thickness: 1, color: ink });
  p3.drawLine({ start: { x: 394, y: 394 }, end: { x: 394, y: 468 }, thickness: 1, color: ink });
  p3.drawLine({ start: { x: 394, y: 404 }, end: { x: 490, y: 458 }, thickness: 1.3, color: rgb(0.06, 0.46, 0.43) });
  // piecewise parabola y = x^2
  let prev = { x: 394, y: 404 };
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    const pt = { x: 394 + t * 96, y: 404 + t * t * 54 };
    p3.drawLine({ start: prev, end: pt, thickness: 1.4, color: accent });
    prev = pt;
  }
  p3.drawText('y = 2x', { x: 408, y: 446, size: 7.5, font: mono, color: rgb(0.06, 0.46, 0.43) });
  p3.drawText('y = x^2', { x: 460, y: 416, size: 7.5, font: mono, color: accent });
  p3.drawText('(2, 4)', { x: 492, y: 455, size: 7.5, font: mono, color: muted });

  p3.drawRectangle({ x: 75, y: 434, width: 220, height: 32, borderColor: accent, borderWidth: 1, color: boxBg });
  p3.drawText('Enter integer value of 3A', { x: 88, y: 446, size: 9.5, font: mono, color: muted });

  const bytes = await doc.save();
  writeFileSync(resolve(process.cwd(), 'public/sample-jee-paper.pdf'), bytes);
  console.log('Wrote public/sample-jee-paper.pdf', bytes.length, 'bytes');
}

async function buildAnswerKeyPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.CourierBold);

  const p = doc.addPage([595, 420]);
  p.drawRectangle({ x: 0, y: 356, width: 595, height: 64, color: rgb(0.95, 0.96, 1) });
  p.drawText('OFFICIAL ANSWER KEY — JEE MINI MOCK PAPER 2026', { x: 42, y: 388, size: 13, font: bold, color: rgb(0.247, 0.318, 0.71) });
  p.drawText('Import or crop inside Answer Key Manager for automated extraction & verification.', { x: 42, y: 369, size: 9.5, font, color: rgb(0.35, 0.38, 0.45) });

  const rows = [
    ['1', 'Physics Section 1', 'MCQ', 'B'],
    ['2', 'Physics Section 1', 'MSQ', 'A, B, D'],
    ['3', 'Chemistry Section 1', 'MCQ', 'B'],
    ['4', 'Chemistry Section 1', 'NAT', '20'],
    ['5', 'Mathematics Section 1', 'MCQ', 'C'],
    ['6', 'Mathematics Section 1', 'NAT', '4'],
  ];

  let y = 316;
  p.drawText('Q.No', { x: 48, y, size: 10, font: bold });
  p.drawText('Section', { x: 120, y, size: 10, font: bold });
  p.drawText('Type', { x: 310, y, size: 10, font: bold });
  p.drawText('Answer', { x: 400, y, size: 10, font: bold });
  p.drawLine({ start: { x: 42, y: y - 8 }, end: { x: 550, y: y - 8 }, thickness: 1, color: rgb(0.75, 0.78, 0.85) });

  y -= 32;
  for (const [q, sec, type, ans] of rows) {
    p.drawText(`${q}.`, { x: 48, y, size: 11, font: mono });
    p.drawText(sec, { x: 120, y, size: 10.5, font });
    p.drawText(type, { x: 310, y, size: 10.5, font: mono });
    p.drawText(ans, { x: 400, y, size: 11.5, font: mono, color: rgb(0.11, 0.54, 0.35) });
    p.drawLine({ start: { x: 42, y: y - 10 }, end: { x: 550, y: y - 10 }, thickness: 0.5, color: rgb(0.88, 0.9, 0.94) });
    y -= 34;
  }

  const bytes = await doc.save();
  writeFileSync(resolve(process.cwd(), 'public/sample-answer-key.pdf'), bytes);
  console.log('Wrote public/sample-answer-key.pdf', bytes.length, 'bytes');
}

await buildQuestionPaper();
await buildAnswerKeyPdf();
