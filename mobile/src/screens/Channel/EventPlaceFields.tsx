import {
  EVENT_ADDRESS_MAX,
  EVENT_LINK_MAX,
  type EventField,
  type EventForm,
  type EventPlaceKind,
  withEventField,
} from "@stoop/core/eventForm";
import type { Channel } from "@stoop/gen/stoop/chat/v1/channel_pb";
import { Text, View } from "react-native";
import { LinkIcon, MapPinIcon } from "../../components/Icons";
import { tokens, useTheme } from "../../theme";
import EventRoomPicker from "./EventRoomPicker";
import EventTextField from "./EventTextField";
import Segmented from "./Segmented";

const KINDS: readonly { value: EventPlaceKind; label: string }[] = [
  { value: "voice", label: "Voice room" },
  { value: "address", label: "In person" },
  { value: "link", label: "Link" },
];

// Where, in the event's form (EventForm), as web's PlaceFields: the kind
// of place picked explicitly from three segments of one control
// (Segmented), and under it the one field for that kind: the voice room
// (EventRoomPicker), an in-person place as text, or a web link, each
// field marked by its kind's icon rather than labelled again. Each kind
// keeps what was typed in it.
export default function EventPlaceFields({
  form,
  rooms,
  errors,
  locked,
  noPlace = false,
  onChange,
  onLeave,
  onReveal,
}: {
  form: EventForm;
  // The voice rooms the event may use (core/eventForm eventRooms).
  rooms: readonly Channel[];
  errors: Record<"place" | "room" | "address" | "link", string | null>;
  locked: boolean;
  // "No place set" is a choice of room (an edit of an event whose room
  // was deleted).
  noPlace?: boolean;
  onChange: (update: (form: EventForm) => EventForm) => void;
  // A field was left: its problems are said from then on.
  onLeave: (field: EventField) => void;
  // A field took the caret or the room list opened: bring the place's
  // fields into view.
  onReveal: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ gap: 6 }}>
      <Segmented
        label="Where"
        options={KINDS}
        value={form.placeKind}
        disabled={locked}
        testID="event-place"
        onChange={(kind) => onChange((current) => withEventField(current, "placeKind", kind))}
      />
      {form.placeKind === "voice" && (
        <EventRoomPicker
          rooms={rooms}
          value={form.voiceChannelId}
          error={errors.room}
          locked={locked}
          noPlace={noPlace}
          onChange={(roomId) => onChange((current) => withEventField(current, "voiceChannelId", roomId))}
          onOpen={onReveal}
        />
      )}
      {form.placeKind === "address" && (
        <EventTextField
          label="Place"
          value={form.address}
          onChangeText={(text) => onChange((current) => withEventField(current, "address", text))}
          onBlur={() => onLeave("address")}
          onFocus={onReveal}
          locked={locked}
          placeholder="Corner of Maple and 3rd"
          labelShown={false}
          error={errors.address}
          icon={<MapPinIcon color={theme.textMuted} />}
          maxLength={EVENT_ADDRESS_MAX * 2}
          testID="event-address"
        />
      )}
      {form.placeKind === "link" && (
        <EventTextField
          label="Link"
          value={form.link}
          onChangeText={(text) => onChange((current) => withEventField(current, "link", text))}
          onBlur={() => onLeave("link")}
          onFocus={onReveal}
          locked={locked}
          placeholder="https://"
          labelShown={false}
          error={errors.link}
          icon={<LinkIcon color={theme.textMuted} size={18} />}
          keyboardType="url"
          url
          maxLength={EVENT_LINK_MAX * 2}
          testID="event-link"
        />
      )}
      {errors.place && (
        <Text style={{ color: theme.danger, fontSize: tokens.textSm }} accessibilityRole="alert">
          {errors.place}
        </Text>
      )}
    </View>
  );
}
