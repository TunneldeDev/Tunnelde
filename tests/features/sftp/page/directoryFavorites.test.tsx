import "./support";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";

import { SftpPage } from "@/features/sftp/components/SftpPage";
import type { Host, SshSession } from "@/lib/api/types";
import { directoryFavoritesSnapshot } from "@/lib/files/directoryFavorites";
import { useHosts } from "@/store/hosts/hosts";
import { useSsh } from "@/store/session/ssh";
import { currentPath, editPath, fsMock, listingFor, remoteListing, session } from "./support";

const host: Host = {
  id: session.hostId,
  name: session.title,
  host: "10.0.0.5",
  username: "root",
  port: 22,
  groupId: null,
  authMethod: "key",
  keyPath: "fixture-private-key-path",
  favorite: false,
  color: null,
  tags: [],
  note: "fixture-private-note",
  sortOrder: 0,
  lastUsedAt: null,
  createdAt: 1,
  updatedAt: 1,
};

function singlePane(connection: SshSession, path: string) {
  return (
    <SftpPage
      sessionId={connection.id}
      scopeId={`favorites-${connection.id}`}
      single={{
        source: { kind: "remote", sessionId: connection.id },
        path,
        ownerSessionId: connection.id,
      }}
    />
  );
}

function favoriteButton(pane: number) {
  return within(document.querySelectorAll(".sftp-pane")[pane] as HTMLElement).getByRole("button", {
    name: "Folder favorites",
  });
}

function selectFavoriteAction(name: string) {
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

it("favorites the displayed directory through the keyboard and shares it across sessions of only that host", async () => {
  const second = { ...session, id: "second-session" };
  const other = { ...session, id: "other-session", hostId: "other-host", title: "Other" };
  useSsh.setState({ sessions: [session, second, other] });
  useHosts.setState({ hosts: [host, { ...host, id: other.hostId, name: other.title }] });
  render(
    <>
      {singlePane(session, "/srv/project")}
      {singlePane(second, "/home")}
      {singlePane(other, "/home")}
    </>,
  );
  await waitFor(() => expect(currentPath(0)).toBe("/srv/project"));
  const input = editPath(0, "/unsubmitted-draft");
  fireEvent.keyDown(favoriteButton(0), { key: "ArrowDown" });
  const add = screen.getByRole("menuitem", { name: "Favorite current folder" });
  expect(document.activeElement).toBe(add);
  fireEvent.keyDown(add, { key: "Escape" });
  expect(document.activeElement).toBe(favoriteButton(0));
  expect(input.value).toBe("/unsubmitted-draft");
  expect(input.isConnected).toBe(true);

  fireEvent.keyDown(favoriteButton(0), { key: "ArrowDown" });
  fireEvent.keyDown(screen.getByRole("menuitem", { name: "Favorite current folder" }), { key: "Enter" });
  await waitFor(() => expect(directoryFavoritesSnapshot()).toContain("/srv/project"));
  expect(directoryFavoritesSnapshot()).not.toMatch(/unsubmitted-draft|fixture-private|session-1/);

  fireEvent.click(favoriteButton(2));
  const otherMenu = screen.getByRole("menu", { name: "Folder favorites" });
  expect(within(otherMenu).queryByRole("menuitem", { name: "/srv/project" })).toBeNull();
  fireEvent.keyDown(otherMenu, { key: "Escape" });

  fireEvent.click(favoriteButton(1));
  selectFavoriteAction("/srv/project");
  await waitFor(() => expect(currentPath(1)).toBe("/srv/project"));
  expect(fsMock.list).toHaveBeenLastCalledWith(
    { kind: "remote", sessionId: second.id },
    "/srv/project",
  );
  fireEvent.click(favoriteButton(1));
  selectFavoriteAction("Remove current folder from favorites");
  await waitFor(() => expect(directoryFavoritesSnapshot()).toBeNull());
  fireEvent.click(favoriteButton(0));
  expect(screen.getByRole("menuitem", { name: "No favorite folders yet" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("retains the exact remote path and lets the user remove it after the directory disappears", async () => {
  useHosts.setState({ hosts: [host] });
  const original = "/C:/data/literal\\name";
  const connection = { ...session, id: "missing-favorite" };
  useSsh.setState({ sessions: [connection] });
  let exists = true;
  fsMock.list.mockImplementation(async (source, path) => {
    if (path === original && !exists) throw new Error("Directory vanished");
    return { ...listingFor(source), path: path ?? "/" };
  });
  render(singlePane(connection, original));
  await waitFor(() => expect(currentPath()).toBe(original));
  fireEvent.click(favoriteButton(0));
  selectFavoriteAction("Favorite current folder");
  await waitFor(() => expect(directoryFavoritesSnapshot()).toContain("literal"));

  const input = editPath(0, "/elsewhere");
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(currentPath()).toBe("/elsewhere"));
  exists = false;
  fsMock.list.mockClear();

  fireEvent.click(favoriteButton(0));
  selectFavoriteAction(original);
  await screen.findByText(/Directory vanished/);
  expect(fsMock.list).toHaveBeenCalledWith({ kind: "remote", sessionId: connection.id }, original);
  // A failed cached navigation keeps the last verified listing visible while
  // exposing the error, so the invalid favorite can still be removed.
  expect(currentPath()).toBe(original);

  fireEvent.click(favoriteButton(0));
  selectFavoriteAction("Remove saved folders…");
  const removal = screen.getByRole("menuitem", { name: `Remove ${original} from favorites` });
  fireEvent.keyDown(screen.getByRole("menuitem", { name: "Back to favorites" }), { key: "End" });
  expect(document.activeElement).toBe(removal);
  fireEvent.keyDown(removal, { key: "Enter" });
  await waitFor(() => expect(directoryFavoritesSnapshot()).toBeNull());
  expect(fsMock.list).toHaveBeenCalledTimes(1);
});

it("follows the pane source and hides saved paths after switching away or editing the host address", async () => {
  useHosts.setState({ hosts: [host] });
  const temporary = { ...session, id: "temp-session", hostId: "temporary", title: "Temporary" };
  useSsh.setState({ sessions: [session, temporary] });
  render(<SftpPage sessionId={session.id} scopeId="change-source" />);
  await screen.findByText(remoteListing.entries[0]!.name);
  const panes = document.querySelectorAll<HTMLElement>(".sftp-pane");
  expect(within(panes[0]!).queryByRole("button", { name: "Folder favorites" })).toBeNull();
  fireEvent.click(favoriteButton(1));
  selectFavoriteAction("Favorite current folder");
  await waitFor(() => expect(directoryFavoritesSnapshot()).toContain(remoteListing.path));

  const select = (name: string) => {
    fireEvent.click(within(panes[1]!).getByRole("button", { name: "Source" }));
    fireEvent.click(within(screen.getByRole("listbox", { name: "Source" })).getByRole("option", { name }));
  };
  select("Temporary");
  expect(within(panes[1]!).queryByRole("button", { name: "Folder favorites" })).toBeNull();
  select(session.title);
  await waitFor(() => expect(currentPath(1)).toBe(remoteListing.path));
  fireEvent.click(favoriteButton(1));
  expect(screen.getByRole("menuitem", { name: remoteListing.path })).toBeTruthy();
  act(() => useHosts.setState({ hosts: [{ ...host, port: 2222 }] }));
  expect(screen.queryByRole("menu", { name: "Folder favorites" })).toBeNull();
  expect(within(panes[1]!).queryByRole("button", { name: "Folder favorites" })).toBeNull();
  expect(directoryFavoritesSnapshot()).toContain(remoteListing.path);
});
