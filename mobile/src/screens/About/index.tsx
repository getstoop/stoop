import { CONTACT_LABEL, CONTACT_URL } from "@stoop/core/contact";
import { useRouter } from "expo-router";
import { Alert, Image, Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { APP_VERSION } from "../../appVersion";
import Section from "../../components/Section";
import { usePushOnce } from "../../hooks/usePushOnce";
import { type Theme, tokens, useTheme } from "../../theme";
import AboutRow from "./AboutRow";

// About the app, from Welcome and from the You tab, so with or without
// a server: who publishes it, how to reach them (their contact page, in
// the browser), where a matter on a server goes instead, the terms of
// use, and the version.
export default function About() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const styles = makeStyles(theme);
  const router = useRouter();
  const pushOnce = usePushOnce();

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
      <View style={styles.app}>
        <Image
          source={require("../../../assets/mark.png")}
          style={styles.mark}
          tintColor={theme.accent}
          accessibilityRole="image"
          accessibilityLabel="Stoop"
        />
        <Text style={styles.title} accessibilityRole="header">
          Stoop
        </Text>
        <Text style={styles.publisher}>An app by getstoop LLC</Text>
      </View>
      <Text style={styles.paragraph}>
        getstoop LLC makes this app. It does not run your server and cannot see what is on it. Each server is run by its
        own operator.
      </Text>
      <View style={styles.group}>
        <Section title="About the app">
          <AboutRow
            label="Contact getstoop LLC"
            detail={CONTACT_LABEL}
            leaves
            testID="about-contact"
            onPress={() => Linking.openURL(CONTACT_URL).catch(() => Alert.alert("Couldn't open the link"))}
          />
        </Section>
        <Text style={styles.caption}>For the app itself: a fault, the store listing, the terms of use.</Text>
      </View>
      <View style={styles.group}>
        <Section title="About a server">
          <Text style={styles.pointer}>
            For anything on a server, ask the people who run it. Press and hold the server on the You tab, then choose
            Server info.
          </Text>
        </Section>
      </View>
      <Section title="This app">
        <AboutRow label="Terms of use" testID="about-terms" onPress={() => pushOnce(() => router.push("/terms"))} />
        <AboutRow label="Version" value={APP_VERSION} divided testID="about-version" />
      </Section>
    </ScrollView>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.surface,
    },
    content: {
      gap: 16,
      paddingTop: 8,
      paddingHorizontal: 16,
    },
    app: {
      alignItems: "center",
      gap: 8,
      paddingVertical: 8,
    },
    mark: {
      width: 56,
      height: 56,
    },
    title: {
      marginTop: 4,
      color: theme.text,
      fontSize: tokens.textXl,
      lineHeight: tokens.textXl * tokens.leadingTight,
      fontWeight: "700",
    },
    publisher: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    paragraph: {
      marginHorizontal: 4,
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    group: {
      gap: 8,
    },
    caption: {
      marginHorizontal: 4,
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    pointer: {
      padding: 14,
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
  });
}
