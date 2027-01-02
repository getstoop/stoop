import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { useFocusEffect } from "expo-router";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { sentence, stopped } from "../../api/invites";
import { hostOf } from "../../api/probe";
import { sessionToken } from "../../api/servers";
import { createSpace, loadSpaces } from "../../api/spaces";
import type { SavedServer } from "../../servers";
import { useTheme } from "../../theme";
import InviteNotice from "../Invite/InviteNotice";
import { createOnce } from "./createOnce";
import { makeStyles } from "./styles";

// The server's limit (cleanSpaceName in internal/chat/spaces.go), which
// has the last word.
const MAX_SPACE_NAME = 50;

// Add a space's second step: a new space on this server, by its name
// alone. The button says "Creating…" until the sheet closes on the
// space. A create that gets no answer is not tried again blindly
// (createOnce.ts): a second space is one the app can't delete.
export default function CreateStep({
  server,
  before,
  unsure,
  onBack,
  onCreated,
  onEnded,
}: {
  server: SavedServer;
  // The account's spaces as the sheet opened, to tell a new one by.
  before: readonly Space[];
  // Whether the last create may have made its space (createOnce.ts),
  // kept by the sheet so that it outlasts going Back.
  unsure: RefObject<boolean>;
  onBack: () => void;
  onCreated: (spaceId: string) => void;
  // The sign-in turned out to have ended.
  onEnded: () => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [name, setName] = useState("");
  const [focused, setFocused] = useState(false);
  const [creating, setCreating] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  // As the first step's: whether a create is out (a second tap before
  // the redraw sends nothing), and whether the sheet is still up (closed
  // meanwhile, the space is still made but not picked).
  const creatingNow = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // Android's own back goes to the first step, as Back does; while a
  // create is out it closes the sheet, as a swipe down does on iOS.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (creatingNow.current) return false;
        onBack();
        return true;
      });
      return () => sub.remove();
    }, [onBack]),
  );

  const wanted = name.trim();

  const create = async () => {
    if (!wanted || creatingNow.current) return;
    creatingNow.current = true;
    setCreating(true);
    setRefusal(null);
    const token = await sessionToken(server.id).catch(() => null);
    if (!open.current) return;
    if (!token) return onEnded();
    const outcome = await createOnce({
      create: () => createSpace(server.origin, token, wanted),
      load: () => loadSpaces(server.origin, token),
      before,
      unsure,
    });
    if (!open.current) return;
    if (outcome.kind === "created") return onCreated(outcome.spaceId);
    if (outcome.kind === "ended") return onEnded();
    creatingNow.current = false;
    setCreating(false);
    setRefusal(
      outcome.kind === "refused" ? stopped(sentence(outcome.message)) : `Couldn't reach ${hostOf(server.origin)}.`,
    );
  };

  const canCreate = wanted !== "" && !creating;

  return (
    <>
      <View style={styles.header}>
        {/* Not while a create is out: left then, its answer would go
            unsaid, and creating again could make a second space. */}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: creating }}
          disabled={creating}
          onPress={onBack}
          testID="create-space-back"
          style={[styles.headerButton, creating && styles.disabled]}
        >
          <Text style={styles.headerLabel}>Back</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          New space
        </Text>
        <View style={styles.headerButton} />
      </View>
      <ScrollView contentContainerStyle={styles.main} keyboardShouldPersistTaps="handled">
        <View style={styles.field}>
          <Text style={styles.label} nativeID="create-space-name">
            Space name
          </Text>
          <TextInput
            value={name}
            onChangeText={(next) => {
              // As the invite's field: editable while a create is out, so
              // the keyboard stays, but the name doesn't change under it.
              if (creatingNow.current) return;
              setName(next);
              setRefusal(null);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={create}
            submitBehavior="submit"
            accessibilityLabel="Space name"
            accessibilityLabelledBy="create-space-name"
            testID="create-space-name"
            maxLength={MAX_SPACE_NAME}
            autoFocus
            autoCapitalize="words"
            returnKeyType="done"
            style={[styles.input, focused && styles.inputFocused]}
          />
          <Text style={styles.hint}>{`On ${server.name}`}</Text>
        </View>
        {refusal && <InviteNotice heading="Couldn't create the space" body={refusal} />}
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={creating ? "Creating" : "Create"}
          accessibilityState={{ disabled: !canCreate, busy: creating }}
          disabled={!canCreate}
          onPress={create}
          testID="create-space-create"
          style={({ pressed }) => [styles.button, !wanted && styles.disabled, pressed && styles.pressed]}
        >
          {creating && <ActivityIndicator color={theme.onAccent} />}
          <Text style={styles.buttonLabel}>{creating ? "Creating…" : "Create"}</Text>
        </Pressable>
      </View>
    </>
  );
}
