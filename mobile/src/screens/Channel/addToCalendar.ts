import { createEventInCalendarAsync } from "expo-calendar/legacy";
import type { CalendarEntry } from "./eventPlace";

// Opens the device's own new-event screen filled with an event's card
// (eventPlace calendarEntry): the system's sheet on iOS, the calendar
// app's on Android, where the person saves it or not. The app reads and
// writes no calendar itself, so it asks for no calendar permission: on
// iOS 17 and later the sheet needs none, and Android hands the event to
// the calendar app (app.json blocks the calendar permissions the
// package's config would declare). iOS 16 refuses without the full
// calendar permission,
// which the app does not ask for; that refusal, and a phone with no
// calendar app, are thrown for the caller to say.
export async function addToCalendar(entry: CalendarEntry): Promise<void> {
  await createEventInCalendarAsync(entry);
}
