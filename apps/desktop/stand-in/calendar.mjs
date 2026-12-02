/**
 * A plain calendar base for the stand-in (foundry.data.CalendarData). WoDX Chronicle extends it with its own
 * Julian and Gregorian calendar; this base only holds the config and a simple fixed-length year.
 */
const MONTHS = [["January", 31], ["February", 28], ["March", 31], ["April", 30], ["May", 31], ["June", 30], ["July", 31],
  ["August", 31], ["September", 30], ["October", 31], ["November", 30], ["December", 31]];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const SIMPLIFIED_GREGORIAN_CALENDAR_CONFIG = {
  name: "Simplified Gregorian",
  description: "The Gregorian calendar with a leap day every fourth year.",
  years: {yearZero: 0, firstWeekday: 0, leapYear: {leapStart: 0, leapInterval: 4}},
  months: {values: MONTHS.map(([name, days], i) => ({name, abbreviation: name.slice(0, 3), ordinal: i + 1, days, leapDays: name === "February" ? 29 : days}))},
  days: {values: DAYS.map((name, i) => ({name, abbreviation: name.slice(0, 3), ordinal: i + 1})), daysPerYear: 365,
    hoursPerDay: 24, minutesPerHour: 60, secondsPerMinute: 60},
  seasons: {values: [{name: "Spring", monthStart: 3, monthEnd: 5}, {name: "Summer", monthStart: 6, monthEnd: 8},
    {name: "Autumn", monthStart: 9, monthEnd: 11}, {name: "Winter", monthStart: 12, monthEnd: 2}]}
};

export class CalendarData {
  constructor(config = {}) { Object.assign(this, structuredClone(config)); }

  get secondsPerDay() {
    const d = this.days ?? {};
    return (d.hoursPerDay ?? 24) * (d.minutesPerHour ?? 60) * (d.secondsPerMinute ?? 60);
  }

  /** Simple reading with no leap years; calendars that need more override this. */
  timeToComponents(time = 0) {
    const spd = this.secondsPerDay;
    const dpy = this.days?.daysPerYear ?? 365;
    const totalDays = Math.floor(time / spd);
    const year = Math.floor(totalDays / dpy);
    let day = totalDays - (year * dpy);
    let month = 0;
    const months = this.months?.values ?? [];
    while ( month < months.length - 1 && day >= months[month].days ) { day -= months[month].days; month++; }
    const rest = time - (totalDays * spd);
    const mph = this.days?.minutesPerHour ?? 60, spm = this.days?.secondsPerMinute ?? 60;
    return {year, day: totalDays - (year * dpy), month, dayOfMonth: day, dayOfWeek: ((totalDays + (this.years?.firstWeekday ?? 0)) % 7),
      hour: Math.floor(rest / (mph * spm)), minute: Math.floor((rest % (mph * spm)) / spm), second: rest % spm, leapYear: false, season: undefined};
  }

  componentsToTime(c = {}) {
    const mph = this.days?.minutesPerHour ?? 60, spm = this.days?.secondsPerMinute ?? 60;
    const days = ((c.year ?? 0) * (this.days?.daysPerYear ?? 365)) + (c.day ?? 0);
    return (days * this.secondsPerDay) + ((c.hour ?? 0) * mph * spm) + ((c.minute ?? 0) * spm) + (c.second ?? 0);
  }

  isLeapYear() { return false; }
  countLeapYears() { return 0; }

  /** Format a time with one of CONFIG.time.formatters. */
  format(time = globalThis.game?.time?.worldTime ?? 0, formatter = "timestamp", options = {}) {
    const c = typeof time === "object" ? time : this.timeToComponents(time);
    const fn = globalThis.CONFIG?.time?.formatters?.[formatter] ?? ((cal, comp) => cal.constructor.formatTimestamp(cal, comp));
    return fn(this, c, options);
  }

  static formatTimestamp(calendar, c) {
    const p = (n, w = 2) => String(n).padStart(w, "0");
    return `${c.year + (calendar.years?.yearZero ?? 0)}-${p(c.month + 1)}-${p(c.dayOfMonth + 1)} ${p(c.hour)}:${p(c.minute)}:${p(c.second)}`;
  }
}
