import { inviteCaution } from "@stoop/core/inviteCaution";
import { useRef, useState } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SheetControls } from "../../../components/Sheet";
import { useKeyboardHeight } from "../../../hooks/useKeyboardHeight";
import { type Theme, tokens, useTheme } from "../../../theme";
import EventTextField from "../../Channel/EventTextField";
import ExpiryChips from "./ExpiryChips";
import InviteCaution from "./InviteCaution";
import {
  type InviteForm,
  type InviteSettings,
  inviteSettings,
  MAX_INVITE_LABEL,
  MAX_USES_DIGITS,
  NEW_INVITE,
} from "./inviteFormRules";
import InviteTitle from "./InviteTitle";
import UnlimitedRow from "./UnlimitedRow";

// What the window keeps for the screen above the sheet and for the
// sheet's own handle, title and foot.
const AROUND = 132;

// The New invite sheet's form. While the request is out everything is
// locked, Cancel too: the invite may already be made, and its link would
// go with the sheet. A refusal is said over Create invite, what was typed
// kept. The sheet reaches down behind the keyboard while a field has it,
// and what does not fit above scrolls, Max uses brought into view. An
// invite left open-ended, with no limit on its uses or no expiry, says so
// over the hint, in web's words (core/inviteCaution).
export default function InviteFields({
  spaceName,
  creating,
  failure,
  sheet,
  onChange,
  onCreate,
}: {
  spaceName: string;
  creating: boolean;
  failure: string | null;
  sheet: SheetControls;
  // Something in the form changed since the failure.
  onChange: () => void;
  onCreate: (settings: InviteSettings) => void;
}) {
  const styles = makeStyles(useTheme());
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  // The sheet's foot is already clear of the bottom inset.
  const lift = Math.max(0, useKeyboardHeight() - insets.bottom);
  const [form, setForm] = useState<InviteForm>(NEW_INVITE);
  const [usesInvalid, setUsesInvalid] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const usesFocused = useRef(false);
  const caution = inviteCaution({ unlimited: form.unlimited, never: form.expiry === 0 });

  const change = (changed: Partial<InviteForm>) => {
    setForm((now) => ({ ...now, ...changed }));
    onChange();
  };

  const create = () => {
    if (sheet.closing()) return;
    const settings = inviteSettings(form);
    setUsesInvalid(!settings);
    if (settings) onCreate(settings);
  };

  return (
    <>
      <InviteTitle
        title="New invite"
        action="Cancel"
        disabled={creating}
        onPress={sheet.dismiss}
        testID="new-invite-cancel"
      />
      <View
        style={{ maxHeight: window.height - insets.top - insets.bottom - lift - AROUND, marginBottom: lift }}
        // Swipes on the fields are the fields', from where they start.
        onLayout={(event) => sheet.hold(event.nativeEvent.layout.y)}
      >
        <ScrollView
          ref={scroll}
          style={styles.scroll}
          contentContainerStyle={styles.fields}
          keyboardShouldPersistTaps="handled"
          persistentScrollbar
          // Shrunk for the keyboard.
          onLayout={() => {
            if (usesFocused.current) scroll.current?.scrollToEnd({ animated: true });
          }}
        >
          <EventTextField
            label="Label (optional)"
            value={form.label}
            onChangeText={(label) => change({ label })}
            locked={creating}
            placeholder="What is it for? e.g. Tuesday book club"
            counter={`${form.label.length}/${MAX_INVITE_LABEL}`}
            hint="Only people who see the invites list see it. It helps you tell invites apart later."
            error={null}
            maxLength={MAX_INVITE_LABEL}
            testID="invite-label"
          />
          <ExpiryChips picked={form.expiry} locked={creating} onPick={(expiry) => change({ expiry })} />
          <EventTextField
            label="Max uses"
            value={form.maxUses}
            onChangeText={(maxUses) => {
              setUsesInvalid(false);
              change({ maxUses });
            }}
            onFocus={() => {
              usesFocused.current = true;
              scroll.current?.scrollToEnd({ animated: true });
            }}
            onBlur={() => {
              usesFocused.current = false;
            }}
            locked={creating}
            off={form.unlimited}
            error={usesInvalid ? "A whole number of at least 1." : null}
            keyboardType="number-pad"
            maxLength={MAX_USES_DIGITS}
            testID="invite-max-uses"
          />
          <UnlimitedRow
            checked={form.unlimited}
            disabled={creating}
            onChange={(unlimited) => {
              setUsesInvalid(false);
              change({ unlimited });
            }}
          />
          {caution && <InviteCaution text={caution} />}
          <Text style={styles.hint}>
            Anyone with the link joins {spaceName} as a member. A one-use invite that expires in a day is the safest way
            to let one person in.
          </Text>
        </ScrollView>
        {failure && (
          <Text style={styles.failure} accessibilityRole="alert">
            {failure}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create invite"
          accessibilityState={{ disabled: creating, busy: creating }}
          disabled={creating}
          testID="invite-create"
          onPress={create}
          style={({ pressed }) => [styles.create, creating && styles.off, pressed && styles.pressed]}
        >
          <Text style={styles.createText}>Create invite</Text>
        </Pressable>
      </View>
    </>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    scroll: {
      flexGrow: 0,
    },
    fields: {
      gap: 12,
      paddingHorizontal: 8,
      paddingBottom: 4,
    },
    hint: {
      color: theme.textMuted,
      fontSize: tokens.textSm,
    },
    failure: {
      marginTop: 12,
      marginHorizontal: 8,
      color: theme.danger,
      fontSize: tokens.textUi,
    },
    create: {
      minHeight: 48,
      marginTop: 12,
      marginHorizontal: 8,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusLg,
      backgroundColor: theme.accent,
    },
    off: {
      opacity: tokens.disabled,
    },
    pressed: {
      opacity: 0.85,
    },
    createText: {
      color: theme.onAccent,
      fontSize: 16,
      fontWeight: "600",
    },
  });
}
