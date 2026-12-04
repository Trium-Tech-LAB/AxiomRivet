import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { BugButton } from "@/components/feedback/BugButton";
import { SourceProvider } from "@/components/source/SourceViewer";
import { getCurrentUser } from "@/lib/auth";

export const Route = createFileRoute("/_app")({
  beforeLoad: async () => {
    const user = await getCurrentUser();
    if (!user) throw redirect({ to: "/login" });
    return { user };
  },
  component: AppLayout,
});

/** Every signed-in screen, with its bug button and the source viewer beside it. */
function AppLayout() {
  return (
    <>
      <SourceProvider>
        <Outlet />
      </SourceProvider>
      <BugButton />
    </>
  );
}
