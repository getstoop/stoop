import { create } from "@bufbuild/protobuf";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { instanceStatusQuery } from "../../api/queries";
import { GetInstanceStatusResponseSchema } from "../../gen/stoop/instance/v1/instance_pb";
import { Field } from "../Field";
import { FrontDoor, Nameplate } from ".";

// The frame with the server's status answered here, so the nameplate has
// something to show without a server.
function WithStatus({
  name,
  description,
  children,
}: {
  name: string;
  description: string;
  children: ReactNode;
}) {
  const [queryClient] = useState(() => {
    const client = new QueryClient();
    client.setQueryData(
      instanceStatusQuery.queryKey,
      create(GetInstanceStatusResponseSchema, {
        instanceName: name,
        instanceDescription: description,
      }),
    );
    return client;
  });
  return (
    <QueryClientProvider client={queryClient}>
      <div style={{ height: "100vh" }}>{children}</div>
    </QueryClientProvider>
  );
}

function SignInForm() {
  return (
    <form className="front-door-form" onSubmit={(e) => e.preventDefault()}>
      <h2 className="front-door-heading">Welcome back.</h2>
      <Field label="Username">
        <input autoComplete="username" />
      </Field>
      <Field label="Password">
        <input type="password" autoComplete="current-password" />
      </Field>
      <button type="submit" className="primary">
        Log in
      </button>
    </form>
  );
}

const meta: Meta<typeof FrontDoor> = {
  title: "Components/FrontDoor",
  component: FrontDoor,
  parameters: { layout: "fullscreen" },
};
export default meta;

export const SignIn: StoryObj = {
  render: () => (
    <WithStatus
      name="Maple Street"
      description="The block's group chat. Porch news, tool lending, and who's bringing what on Saturday."
    >
      <FrontDoor>
        <SignInForm />
      </FrontDoor>
    </WithStatus>
  ),
};

export const FreshServer: StoryObj = {
  render: () => (
    <WithStatus name="Rusty Awning" description="">
      <FrontDoor>
        <SignInForm />
      </FrontDoor>
    </WithStatus>
  ),
};

export const WithExtras: StoryObj = {
  render: () => (
    <WithStatus name="Maple Street" description="Not shown here.">
      <FrontDoor
        aside={
          <Nameplate description={false}>
            <p className="muted">Something under the nameplate.</p>
          </Nameplate>
        }
      >
        <SignInForm />
      </FrontDoor>
    </WithStatus>
  ),
};
