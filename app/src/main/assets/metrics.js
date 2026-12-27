// SPDX-License-Identifier: GPL-3.0-only
'use strict';
/* What the app knows how to show. Data arrives in metric units; `u` picks display units.
   kind: sum (daily totals) | heart (daily avg/min/max) | point | bp | sleep | workout */
const Units = { value: null, imperial: () => Units.value ? Units.value === 'imperial' : /-US\b/.test(navigator.language) };
const same = (unit, dp) => () => ({ unit, dp, to: v => v, from: v => v });
const dual = (metric, imperial) => () => {
  const [unit, dp, k, add = 0] = Units.imperial() ? imperial : metric;
  return { unit, dp, to: v => v * k + add, from: v => (v - add) / k };
};
const METRICS = [
  { id: 'steps', name: 'Steps', group: 'Activity', kind: 'sum', raw: true, perm: 'STEPS', u: same('steps', 0),
    about: 'Totals come from Health Connect, which drops double counts when several apps log the same walk. If one app recorded more than that total, Baseline uses that app’s number.' },
  { id: 'distance', name: 'Distance', group: 'Activity', kind: 'sum', raw: true, perm: 'DISTANCE', u: dual(['km', 2, .001], ['mi', 2, 1 / 1609.344]),
    about: 'Walking, running and cycling distance added up per day.' },
  { id: 'energy', name: 'Active energy', group: 'Activity', kind: 'sum', raw: true, perm: 'ACTIVE_CALORIES_BURNED', u: same('kcal', 0),
    about: 'Energy burned by moving, on top of what your body uses at rest. Wearables estimate this, so trends mean more than exact numbers.' },
  { id: 'floors', name: 'Floors climbed', group: 'Activity', kind: 'sum', raw: true, perm: 'FLOORS_CLIMBED', u: same('floors', 0),
    about: 'Counted by devices with a barometer.' },
  { id: 'workout', name: 'Workouts', group: 'Activity', kind: 'workout', perm: 'EXERCISE', write: true, u: same('min', 0),
    about: 'Sessions logged by you or by any app that shares workouts with Health Connect.' },
  { id: 'sleep', name: 'Sleep', group: 'Sleep', kind: 'sleep', perm: 'SLEEP', write: true, u: same('h', 1),
    about: 'Each night is filed under the day you woke up. Time awake is left out. If two apps track the same night, the longer log is used.' },
  { id: 'resting', name: 'Resting heart rate', group: 'Heart and breathing', kind: 'point', perm: 'RESTING_HEART_RATE', write: true, u: same('bpm', 0), min: 25, max: 220,
    about: 'Your pulse when fully at rest. Poor sleep, alcohol, illness and hard training can all push it up for a few days.' },
  { id: 'hrv', name: 'Heart rate variability', group: 'Heart and breathing', kind: 'point', perm: 'HEART_RATE_VARIABILITY', u: same('ms', 0),
    about: 'RMSSD: how much the gap between beats varies. It differs hugely between people, so compare it only with your own history.' },
  { id: 'heart', name: 'Heart rate', group: 'Heart and breathing', kind: 'heart', perm: 'HEART_RATE', u: same('bpm', 0),
    about: 'Each bar runs from the lowest reading to the highest. The dark mark is the average.' },
  { id: 'bp', name: 'Blood pressure', group: 'Heart and breathing', kind: 'bp', perm: 'BLOOD_PRESSURE', write: true, u: same('mmHg', 0), min: 20, max: 280,
    about: 'Systolic over diastolic. Sit for five minutes first and use the same arm, or readings won’t compare well.' },
  { id: 'spo2', name: 'Blood oxygen', group: 'Heart and breathing', kind: 'point', perm: 'OXYGEN_SATURATION', write: true, u: same('%', 0), min: 50, max: 100,
    about: 'SpO2. Wrist sensors are often off by a few percent, more so with cold hands or movement.' },
  { id: 'resp', name: 'Respiratory rate', group: 'Heart and breathing', kind: 'point', perm: 'RESPIRATORY_RATE', u: same('br/min', 1),
    about: 'Breaths per minute, usually measured while you sleep.' },
  { id: 'vo2', name: 'VO2 max', group: 'Heart and breathing', kind: 'point', perm: 'VO2_MAX', u: same('mL/kg/min', 1),
    about: 'Aerobic capacity. Watches estimate it from pace and heart rate.' },
  { id: 'weight', name: 'Weight', group: 'Body', kind: 'point', perm: 'WEIGHT', write: true, u: dual(['kg', 1, 1], ['lb', 1, 2.2046226]), min: 2, max: 600,
    about: 'Day-to-day swings are mostly water. The month view tells you more than any single weigh-in.' },
  { id: 'fat', name: 'Body fat', group: 'Body', kind: 'point', perm: 'BODY_FAT', write: true, u: same('%', 1), min: 1, max: 80,
    about: 'Smart scales estimate this from electrical resistance, which shifts with hydration.' },
  { id: 'height', name: 'Height', group: 'Body', kind: 'point', perm: 'HEIGHT', write: true, u: dual(['cm', 0, 100], ['in', 1, 39.3700787]), min: .4, max: 2.6, long: true,
    about: 'Other apps use this for BMI, distance and calorie estimates.' },
  { id: 'temp', name: 'Body temperature', group: 'Body', kind: 'point', perm: 'BODY_TEMPERATURE', write: true, u: dual(['°C', 1, 1], ['°F', 1, 1.8, 32]), min: 30, max: 44,
    about: 'Readings from different places (mouth, ear, armpit) aren’t interchangeable.' },
  { id: 'water', name: 'Water', group: 'Body', kind: 'sum', perm: 'HYDRATION', write: true, records: true, u: dual(['mL', 0, 1000], ['fl oz', 0, 33.8140227]), min: .001, max: 5,
    about: 'Everything you logged as a drink, added up per day.' },
  { id: 'glucose', name: 'Blood glucose', group: 'Body', kind: 'point', perm: 'BLOOD_GLUCOSE', write: true, u: dual(['mmol/L', 1, 1], ['mg/dL', 0, 18.0156]), min: .6, max: 50,
    about: 'Meals move this a lot, so note when you measured.' },
];
const EXERCISE = {
  55: 'Weightlifting', 45: 'Strength training', 53: 'Walking', 33: 'Running', 34: 'Treadmill run', 4: 'Cycling',
  5: 'Stationary bike', 21: 'Hiking', 49: 'Pool swim', 48: 'Open water swim', 31: 'Rowing', 61: 'Rowing machine',
  60: 'Elliptical', 20: 'HIIT', 57: 'Yoga', 27: 'Pilates', 46: 'Stretching', 8: 'Calisthenics', 29: 'Rock climbing',
  3: 'Basketball', 41: 'Soccer', 51: 'Tennis', 38: 'Skiing', 39: 'Snowboarding', 22: 'Ice hockey', 10: 'Dancing',
  24: 'Martial arts', 7: 'Boxing', 16: 'Golf', 59: 'Stair machine', 44: 'Stair climbing', 1: 'Badminton', 2: 'Baseball',
  6: 'Boot camp', 11: 'Exercise class', 13: 'American football', 17: 'Guided breathing', 18: 'Gymnastics', 19: 'Handball', 23: 'Ice skating',
  25: 'Paddling', 28: 'Racquetball', 37: 'Skating', 40: 'Snowshoeing', 42: 'Softball', 43: 'Squash', 50: 'Table tennis',
  52: 'Volleyball', 56: 'Wheelchair', 58: 'Other workout',
};
const SOURCES = {
  'app.baseline.health': 'Entered here', 'com.fitbit.FitbitMobile': 'Google Health', android: 'This phone',
  'com.google.android.apps.fitness': 'Google Fit', 'com.garmin.android.apps.connectmobile': 'Garmin Connect',
  'com.sec.android.app.shealth': 'Samsung Health', 'com.withings.wiscale2': 'Withings', 'com.hevy': 'Hevy',
  'nodomain.freeyourgadget.gadgetbridge.nightly': 'Gadgetbridge (nightly)', 'com.strava': 'Strava', 'com.ouraring.oura': 'Oura', 'nodomain.freeyourgadget.gadgetbridge': 'Gadgetbridge',
};
