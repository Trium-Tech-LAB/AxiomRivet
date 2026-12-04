import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { BugButton } from "@/components/feedback/BugButton";
import { getCurrentUser } from "@/lib/auth";

export const Route = createFileRoute("/_app")({
  beforeLoad: async () => {
    const user = await getCurrentUser();
    if (!user) throw redirect({ to: "/login" });
    // The database refuses a session without its second factor; this only routes to it.
    if (!user.aal2) throw redirect({ to: "/second-factor" });
    return { user };
  },
  component: AppLayout,
});

/** Every signed-in screen, with its bug button. */
function AppLayout() {
  return (
    <>
      <Outlet />
      <BugButton />
    </>
  );
}
