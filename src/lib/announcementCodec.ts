export interface LectureSlot {
  courseCode: string;
  courseTitle: string;
  lecturer: string;
  time: string;
  venue: string;
}

export interface LectureAnnouncementPayload {
  heading: string;
  lectures: LectureSlot[];
  announcedBy: string;
}

export const LECTURE_ANNOUNCEMENT_HEADING = "THE TOMORROW'S LECTURE IS AS FOLLOWS";

export function buildLectureAnnouncementMessage(input: {
  lectures: LectureSlot[];
  announcedBy: string;
}): string {
  const cleanLectures = input.lectures
    .slice(0, 2)
    .map((l) => ({
      courseCode: l.courseCode.trim().toUpperCase(),
      courseTitle: l.courseTitle.trim(),
      lecturer: l.lecturer.trim(),
      time: l.time.trim(),
      venue: l.venue.trim(),
    }))
    .filter((l) => l.courseCode || l.courseTitle || l.lecturer || l.time || l.venue);

  const lines: string[] = [
    `📢📣 ${LECTURE_ANNOUNCEMENT_HEADING} 🔊📢`,
    '',
  ];

  cleanLectures.forEach((lec, idx) => {
    if (cleanLectures.length > 1) {
      lines.push(`LECTURE ${idx + 1}:`);
    }
    lines.push(`COURSE CODE: ${lec.courseCode || 'TBA'}`);
    lines.push(`COURSE TITLE: ${lec.courseTitle || 'TBA'}`);
    lines.push(`LECTURER: ${lec.lecturer || 'TBA'}`);
    lines.push(`TIME: ${lec.time || 'TBA'}`);
    lines.push(`VENUE: ${lec.venue || 'TBA'}`);
    if (idx < cleanLectures.length - 1) {
      lines.push('');
    }
  });

  lines.push('');
  lines.push(`ANNOUNCED BY: ${input.announcedBy.trim() || 'Department Admin'}`);

  return lines.join('\n');
}

export function parseLectureAnnouncementMessage(body: string | null | undefined): LectureAnnouncementPayload | null {
  if (!body || !body.includes(LECTURE_ANNOUNCEMENT_HEADING)) return null;
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 4) return null;

  const lectures: LectureSlot[] = [];
  let current: LectureSlot | null = null;
  let announcedBy = '';

  const pushCurrent = () => {
    if (
      current &&
      (current.courseCode || current.courseTitle || current.lecturer || current.time || current.venue)
    ) {
      lectures.push(current);
    }
  };

  for (const line of lines) {
    if (line.includes(LECTURE_ANNOUNCEMENT_HEADING)) continue;
    if (/^LECTURE\s*\d+\s*:?$/i.test(line)) {
      pushCurrent();
      current = { courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' };
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toUpperCase();
    const val = line.slice(colonIdx + 1).trim();

    if (key === 'ANNOUNCED BY') {
      announcedBy = val;
      continue;
    }

    if (!current) {
      current = { courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' };
    }

    if (key === 'COURSE CODE') {
      if (current.courseCode) {
        pushCurrent();
        current = { courseCode: '', courseTitle: '', lecturer: '', time: '', venue: '' };
      }
      current.courseCode = val;
    } else if (key === 'COURSE TITLE' || key === 'COURSE TITTLE') {
      current.courseTitle = val;
    } else if (key === 'LECTURER') {
      current.lecturer = val;
    } else if (key === 'TIME') {
      current.time = val;
    } else if (key === 'VENUE') {
      current.venue = val;
    }
  }

  pushCurrent();

  if (lectures.length === 0) return null;

  return {
    heading: LECTURE_ANNOUNCEMENT_HEADING,
    lectures,
    announcedBy: announcedBy || 'Department Admin',
  };
}
