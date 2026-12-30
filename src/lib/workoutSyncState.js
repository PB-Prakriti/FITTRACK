// A saved message is transient. The latest snapshot is already safe to edit.
export const isWorkoutEditable = status => status === 'ready' || status === 'saved'
