import type { Texts } from "../i18n";

/*
 * English texts of the card, for Home Assistant in English and in every language other than
 * Czech and Swedish (CURRENT_SPEC.md, Jazyky). The keys follow cs.ts, the source.
 */

const plural = (count: number, one: string, other: string): string => (count === 1 ? one : other);

export const en: Texts = {
  /** Spoken name of the bar with the cards. */
  navigation: "Cards",
  cardDescription: "Temperature, air quality, heating and blinds of your rooms at a glance.",

  status: {
    polluted: "Polluted air",
    veryStuffy: "Very stuffy air",
    stuffy: "Stuffy air",
    humid: "Humid",
    dry: "Dry",
    warm: "Warm",
    cold: "Chilly",
    comfortable: "Comfortable",
  },
  required: { temperature: "temperature", humidity: "humidity", co2: "CO₂", pm25: "PM2.5", houseMode: "house mode" },
  noData: (what, age) => `No data · ${what}${age === undefined ? "" : ` (${age} ago)`}`,
  lastSeen: (age) => `Last report ${age} ago`,

  /** The tile "Venku" at the top of the card and its popup (CURRENT_SPEC.md, Sjednocení s Energií a Domem, Horní řádek). */
  outside: {
    next24: "Next 24 hours",
    rainMost: (amount) => `rain at most ${amount}`,
    noRain: "no rain",
    title: "Outside",
    temperature: "Temperature",
    weather: "Weather",
    humidity: "Humidity",
    today: "Today",
    rain: "Rain",
    air: "Outdoor air",
    illuminance: "Illuminance",
    spoken: "Opens the weather outside.",
  },
  /** The states of a weather entity of Home Assistant in words. */
  rangeBelowZero: (from: string, to: string) => `${from}\u00a0to\u00a0${to}`,
  weatherState: { "clear-night": "Clear", "cloudy": "Cloudy", "exceptional": "Exceptional", "fog": "Fog", "hail": "Hail", "lightning": "Thunderstorm", "lightning-rainy": "Thunderstorm with rain", "partlycloudy": "Partly cloudy", "pouring": "Pouring", "rainy": "Rain", "snowy": "Snow", "snowy-rainy": "Sleet", "sunny": "Sunny", "windy": "Windy", "windy-variant": "Windy, cloudy" },
  airLevel: { good: "good", moderate: "moderate", poor: "poor" },
  summary: "Home summary",

  temperatureLabel: (room, value, stale, history) =>
    `${room}: temperature ${value === undefined ? "unknown" : `${value} °C`}${stale}, room history for ${history}`,
  humidityLabel: (room, value, stale) => `${room}: humidity ${value ?? "unknown"}${stale}, details and history`,
  temperatureTrendLabel: (room, period, direction, history) =>
    `${room}: temperature${direction ? ` ${direction}` : ""} over ${period}, room history for ${history}`,

  airSensor: (label, value, trend, stale) => `${label} ${value ?? "unknown"}${trend ? `, ${trend}` : ""}${stale}`,
  airDescription: (room, sensors, period) =>
    `${room}: air quality, ${sensors || "no sensor"}. Opens the chart for ${period}.`,
  unknownValue: "unknown",
  trend: { rising: "rising", falling: "falling", stable: "stable" },
  trendOver: (direction, period) => `${direction} over ${period}`,

  system: { heating: "Heating", climate: "Air conditioning" },
  heatingMode: { schedule: "Schedule", manual: "Manual", off: "Off", boost: "Boost" },
  climateMode: {
    off: "Off",
    cool: "Cooling",
    wind_free: "WindFree",
    dry: "Dry",
    fan: "Fan",
    heat: "Heating",
    auto: "Auto",
    unknown: "––",
  },
  unknownState: "unknown state",
  hvacDescription: (room, systems, target) =>
    `${room}: ${systems}.${target ? ` Opens the ${target === "heating" ? "heating" : "air conditioning"} controls.` : ""}`,

  window: {
    open: "Open",
    openCount: (count) => `${count} open`,
    closed: "Closed",
    defaultName: (number) => `Window ${number}`,
    spokenSingle: (state, duration) =>
      state === "unknown"
        ? "window state unknown"
        : state === "closed"
          ? "window closed"
          : `window open${duration === undefined ? "" : ` for ${duration}`}`,
    spokenOneOpen: (name, duration) => `window ${name} open${duration === undefined ? "" : ` for ${duration}`}`,
    spokenManyOpen: (names, duration) =>
      `windows ${names} open${duration === undefined ? "" : `, the longest for ${duration}`}`,
    spokenAllClosed: "all windows closed",
    spokenUnknown: "state of the windows unknown",
    conflict: { heating: "window open while heating", cooling: "window open while cooling" },
    description: (room, spoken, conflict, multiple) =>
      `${room}: ${spoken}${conflict ? `; conflict: ${conflict}` : ""}. ${multiple ? "Opens the window overview." : "Opens details and history."}`,
  },

  cover: {
    label: (room, state, moving) => `${room}: blind, ${state}${moving ? ", moving" : ""}. Opens the controls.`,
    position: (position, tilt) => `position ${position}%, tilt ${tilt}%`,
    unknown: "position or tilt unknown",
    presets: (room) => `${room}: blind presets`,
    preset: (room, name, description, available) =>
      `${room}: blind preset ${name}, ${description}. ${available ? "Double-tap or hold to run it." : "The blind is unavailable."}`,
    presetName: { open: "Day", shade: "Shade", dark: "Dark" },
    presetDescription: { open: "raised", shade: "lowered, slats open", dark: "full blackout" },
    hint: "Hold or double-tap",
    unavailable: "The blind is unavailable",
    /** Short text of the bubble at the button; `failed` is the full sentence for screen readers. */
    failedHint: "Could not send",
    failed: (room) => `${room}: the blind script could not be started.`,
  },

  climatePopup: {
    rooms: "Rooms",
    temperature: "Target temperature",
    mode: "Mode",
    modes: { plan: "Schedule", manual: "Manual", boost: "Boost", off: "Off", cool: "Cooling", wind_free: "WindFree", heat: "Heating", fan_only: "Fan", dry: "Drying", auto: "Auto", sleep: "Sleep" },
    unavailable: "Unavailable",
    now: (parts) => `Now ${parts}`,
    heats: "heating",
    targets: (parts) => `Target: ${parts}`,
    mixedModes: (parts) => `Different modes: ${parts}`,
    firstChange: "The first change sets all selected rooms the same.",
    manualFor: "Manual holds",
    offFor: "Off holds",
    manualForChoices: { next: "Until schedule", "30": "30 min", "60": "1 h", "180": "3 h", forever: "Always" },
    offAfter: "Turn off in",
    offAfterChoices: { "0": "Never", "60": "1 h", "180": "3 h", "480": "8 h" },
    untilNextPlan: "Until the next change of the schedule, then back to the schedule.",
    untilTime: (time) => `Until ${time}, then back to the schedule.`,
    untilChanged: "Holds until you change it.",
    offUntilNextPlan: "Off until the next change of the schedule, then back to the schedule.",
    offUntilTime: (time) => `Off until ${time}, then back to the schedule.`,
    offUntilChanged: "Off until you turn it on.",
    runsUntilOff: "Runs until you turn it off.",
    offAt: (time) => `Runs until ${time}, then turns off.`,
    fan: "Fan speed",
    swing: "Air direction",
    fanModes: { auto: "Auto", low: "Low", medium: "Medium", high: "High", turbo: "Turbo", quiet: "Quiet" },
    swingModes: { off: "Fixed", vertical: "Vertical", horizontal: "Horizontal", both: "Both" },
    detail: "Details and history",
    sending: "Sending",
    failed: "It did not work",
  },
  sheet: {
    /** Room detail: the switch of the period of its charts and what the rows under them are called. */
    period: "Period",
    hoursShort: (hours) => `${hours} h`,
    week: "7 days",
    openDetail: "Opens the room detail.",
    cover: "Blind",
    coverCustom: "Custom position",
    linkPage: "Room page",
    linkWeb: "Link",
    hvac: "Heating and air conditioning",
    close: "Close",
    systems: "System",
    commandFailed: "The command could not be sent.",
    loading: "Loading history…",
    historyFailed: "The history could not be loaded.",
    noHistory: (hours) => `No data for ${hours === 1 ? "the last hour" : `the last ${hours} hours`}.`,
    chart: (period) =>
      `Chart of ${period}. The left and right arrow keys move through time, the End key returns to now.`,
  },

  chart: {
    now: "Now",
    yesterday: "yesterday",
  },

  summaryChips: {
    /** The heading of the conflicts above the chips, as in the card Dům. */
    needsYou: "Needs you",
    rooms: (count) => `${count} ${plural(count, "room", "rooms")}`,
    conflict: {
      "window-heating": "Window open · heating on",
      "window-cooling": "Window open · cooling on",
      "cooling-cold": "Cooling although chilly",
    },
    conflictSpoken: {
      "window-heating": "Conflict: a window is open while heating",
      "window-cooling": "Conflict: a window is open while cooling",
      "cooling-cold": "Conflict: cooling although it is chilly",
    },
    windowsOpen: (count) => `${count} ${plural(count, "window", "windows")} open`,
    windowsSpoken: "Open windows",
    manual: "Manual",
    boost: "Boost",
    boostSpoken: "Heating in boost",
    manualSpoken: "Heating set manually",
    heating: (rooms) => `Heating in ${rooms}`,
    heatingSpoken: "Heating",
    climate: "Air conditioning",
    climateSpoken: "Air conditioning on",
    ventilation: "Ventilation mode",
    ventilationSpoken: "On. Opens the details and lets you end it.",
    ventilationOffSpoken: "Off. Opens the last ventilation.",
  },

  ventilation: {
    /** What airing does to the humidity now: the grams of water in a cubic metre of air outside against the rooms. */
    effect: { dries: "Ventilation will dry the air", wets: "Ventilation will make the air more humid", keeps: "Ventilation will not change the humidity" },
    effectDetail: (outside, inside) => `outside ${outside} g/m³, inside ${inside} g/m³`,
    start: "Start ventilation",
    starting: "Starting…",
    off: "Off",
    /** In the tile: "naposledy 07:40", "do 18:17". */
    lastAt: (time) => `last ${time}`,
    until: (time) => `until ${time}`,
    title: "Ventilation mode",
    running: "Running",
    endsBy: "Ends by",
    end: "End",
    ending: "Ending…",
    ended: "Ventilation mode has ended.",
    last: "Last ventilation",
    never: "No ventilation yet.",
    closable: "windows can be closed",
    done: "done",
    quantity: { co2: "CO₂ ppm", temperature: "Temperature °C", humidity: "Humidity g/m³" },
    before: "Before",
    after: "After",
    settledAfter: (minutes) => `After ${minutes} min`,
    settledShort: (minutes) => `+${minutes} min`,
    windowClosed: "window closed",
    roomSpoken: (room, parts) => `${room}: ${parts}`,
    lineSpoken: (label, values) => `${label}: ${values}`,
  },

  duration: {
    lessThanMinute: "less than a minute",
    minute: (count) => `${count} ${plural(count, "minute", "minutes")}`,
    hour: (count) => `${count} ${plural(count, "hour", "hours")}`,
    day: (count) => `${count} ${plural(count, "day", "days")}`,
  },
  /** A period with its article: "the last 2 hours", "the last hour", "the last 90 minutes". */
  period: {
    minute: (count) => (count === 1 ? "the last minute" : `the last ${count} minutes`),
    hour: (count) => (count === 1 ? "the last hour" : `the last ${count} hours`),
  },
};
