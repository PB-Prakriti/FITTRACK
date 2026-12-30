export const MEALS = ['Breakfast', 'Lunch', 'Snacks', 'Dinner']
export const RECOVERY_ITEMS = [
  { id: 'mobility', label: 'Light mobility or stretching' },
  { id: 'hydration', label: 'Hydration checked in' },
  { id: 'energy', label: 'Energy and soreness checked' },
  { id: 'wind-down', label: 'Wind-down before bed' },
]
export const MEAL_PREP_ITEMS = [
  { id: 'pack-lunch', label: 'Pack college lunch' },
  { id: 'pack-snacks', label: 'Pack portable snacks' },
  { id: 'water-bottle', label: 'Fill water bottle' },
  { id: 'essentials', label: 'Pack college essentials' },
]
export const DEFAULT_NUTRITION_TARGETS = {
  caloriesMin: 2300,
  caloriesMax: 2500,
  proteinMin: 85,
  proteinMax: 110,
  waterLitres: 3,
  sleepMin: 7,
  sleepMax: 9,
}
export const DEFAULT_GOALS = [
  { id: 'goal-weight-gain', title: 'Weight Gain', description: 'Build toward a stronger you.', targetLabel: '', targetValue: '', targetUnit: '', progressValue: '', progressNotes: [] },
  { id: 'goal-chest-shoulders', title: 'Chest Development and Wider Shoulders', description: 'Build a balanced, stronger upper body.', targetLabel: '', targetValue: '', targetUnit: '', progressValue: '', progressNotes: [] },
  { id: 'goal-strength', title: 'Strength Restoration', description: 'Rebuild your foundation at a steady pace.', targetLabel: '', targetValue: '', targetUnit: '', progressValue: '', progressNotes: [] },
]
const collegeActivities = [
  ['wake', 'Wake up', '06:00', '06:15'], ['breakfast', 'Breakfast', '06:30', '07:00'],
  ['prepare', 'College preparation', '07:00', '07:45'], ['commute-out', 'Commute to college', '08:00', '09:00'],
  ['college-hours', 'College hours', '09:00', '16:00'], ['snack', 'Snack break', '11:00', '11:15'],
  ['lunch', 'Lunch', '13:00', '13:30'], ['commute-home', 'Return commute', '16:00', '17:00'],
  ['rest', 'Rest time', '17:00', '17:45'], ['workout', 'Workout', '18:00', '19:00'],
  ['dinner', 'Dinner', '19:30', '20:00'], ['study', 'Study time', '20:15', '21:30'],
  ['sleep-prep', 'Sleep preparation', '22:00', '22:30'],
].map(([id, title, startTime, endTime]) => ({ id, title, startTime, endTime }))
export const DEFAULT_COLLEGE = {
  enabled: false,
  collegeDays: { Monday: true, Tuesday: true, Wednesday: true, Thursday: true, Friday: true, Saturday: false, Sunday: false },
  timetable: { classStart: '09:00', classEnd: '16:00', commuteMinutes: 45, breaks: [] },
  dailyTemplate: collegeActivities,
  dailySchedulesByDate: {},
  activityDoneByDate: {},
  mealSuggestions: [
    { id: 'meal-breakfast-1', category: 'Breakfast planner', text: 'Eggs with toast, fruit, and milk' },
    { id: 'meal-breakfast-2', category: 'Breakfast planner', text: 'Paneer or curd with oats and banana' },
    { id: 'meal-lunch-1', category: 'Packable college lunch', text: 'Chicken and rice bowl with vegetables' },
    { id: 'meal-lunch-2', category: 'Packable college lunch', text: 'Egg or paneer wrap with fruit' },
    { id: 'meal-lunch-3', category: 'Packable college lunch', text: 'Fish with rice, packed chilled safely' },
    { id: 'meal-snack-1', category: 'Portable snacks', text: 'Fruit with nuts' },
    { id: 'meal-snack-2', category: 'Portable snacks', text: 'Curd or yogurt cup' },
    { id: 'meal-snack-3', category: 'Portable snacks', text: 'Boiled eggs or a milk carton' },
    { id: 'meal-evening-1', category: 'Evening snack', text: 'Milk and banana' },
    { id: 'meal-evening-2', category: 'Evening snack', text: 'Paneer sandwich' },
    { id: 'meal-dinner-1', category: 'Dinner planner', text: 'Chicken or lean meat with potatoes and greens' },
    { id: 'meal-dinner-2', category: 'Dinner planner', text: 'Fish, dal, or soy with rice and vegetables' },
  ],
  mealPrepByDate: {},
  reminders: { meals: false, water: false, workout: false, sleep: false, collegeEssentials: false },
  sessionMinutes: 45,
  rescheduledWorkouts: {},
}
