"use client";
import { Ellipsis, LogOut, MessageSquare, Moon, Plus, Sun, Trash2 } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAgentChat } from "./config.tsx";
import type { ChatShellProps, ThreadList, ThreadSummary } from "./types.ts";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "./ui/alert-dialog.tsx";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar.tsx";
import { Button, buttonVariants } from "./ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.tsx";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuAction,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	SidebarTrigger,
	useSidebar,
} from "./ui/sidebar.tsx";
import { Skeleton } from "./ui/skeleton.tsx";
import { Spinner } from "./ui/spinner.tsx";
import { TooltipProvider } from "./ui/tooltip.tsx";

const ThreadsContext = createContext<() => void>(() => {});
export function useRefreshThreads() {
	return useContext(ThreadsContext);
}
function grouped(threads: ThreadSummary[], calendar: Intl.DateTimeFormat) {
	const now = new Date();
	const day = Date.parse(calendar.format(now));
	const result: ThreadSummary[][] = [[], [], [], []];
	for (const thread of threads) {
		const delta = (day - Date.parse(calendar.format(new Date(thread.updatedAt)))) / 86_400_000;
		result[delta <= 0 ? 0 : delta === 1 ? 1 : delta < 7 ? 2 : 3].push(thread);
	}
	return result;
}

export function ChatShell({ children, ...props }: ChatShellProps) {
	const { agent, backend, labels } = useAgentChat();
	const { user } = props;
	const [data, setData] = useState<ThreadList | "unavailable">();
	const refresh = useCallback(async () => {
		if (!user || !backend.threads) return;
		try {
			setData(await backend.threads());
		} catch {
			setData("unavailable");
		}
	}, [user, backend]);
	useEffect(() => {
		void refresh();
		window.addEventListener("focus", refresh);
		return () => window.removeEventListener("focus", refresh);
	}, [refresh]);
	// While the one agent works for someone, keep the list (and so the notice) current.
	const busy = typeof data === "object" && data.running !== null;
	useEffect(() => {
		if (!busy) return;
		const timer = setInterval(refresh, 5000);
		return () => clearInterval(timer);
	}, [busy, refresh]);
	return (
		<ThreadsContext.Provider value={refresh}>
			<TooltipProvider delay={0}>
				<SidebarProvider data-agent-chat="" className="h-dvh min-h-0 overflow-hidden font-sans text-foreground">
					<Navigation {...props} data={data} refresh={refresh} />
					<SidebarInset className="min-w-0 overflow-hidden">
						<header className="flex h-15 shrink-0 items-center gap-3 border-b px-3 md:px-6">
							<SidebarTrigger aria-label={labels.openConversations} className="size-11" />
							<span className="text-sm font-semibold tracking-tight md:hidden">{agent.name}</span>
						</header>
						{children}
					</SidebarInset>
				</SidebarProvider>
			</TooltipProvider>
		</ThreadsContext.Provider>
	);
}

function Navigation({
	user,
	activeThread,
	hrefOf,
	newChatHref,
	Link: HostLink,
	onNewChat,
	onDeleted,
	timeZone,
	onToggleTheme,
	onSignOut,
	data,
	refresh,
}: Omit<ChatShellProps, "children"> & { data?: ThreadList | "unavailable"; refresh: () => void }) {
	const { agent, backend, labels, notify } = useAgentChat();
	const Link = HostLink ?? "a";
	const calendar = useMemo(
		() => new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }),
		[timeZone],
	);
	const groups = [labels.groupToday, labels.groupYesterday, labels.groupLastWeek, labels.groupOlder];
	const { setOpenMobile, openMobile, open, isMobile } = useSidebar();
	const [menuFor, setMenuFor] = useState<string | null>(null);
	const focusWasInside = useRef(false);
	useEffect(() => {
		const track = () => {
			focusWasInside.current = Boolean(
				document.activeElement?.closest("[data-slot=sidebar-container], [data-slot=dropdown-menu-content]"),
			);
		};
		document.addEventListener("focusin", track);
		return () => document.removeEventListener("focusin", track);
	}, []);
	// On a phone the sidebar is a sheet: its closing clears the menu too, or it would come back with the sheet.
	useEffect(() => {
		if (isMobile && !openMobile) setMenuFor(null);
	}, [isMobile, openMobile]);
	// Collapsing the desktop sidebar makes it inert: an open row menu (it lives in a portal) is closed with it, and the
	// focus that was in the sidebar or its menu goes to the toggle instead of being lost.
	useEffect(() => {
		if (open || isMobile) return;
		setMenuFor(null);
		if (!focusWasInside.current) return;
		const timer = window.setTimeout(() => document.querySelector<HTMLElement>("[data-sidebar=trigger]")?.focus(), 50);
		return () => window.clearTimeout(timer);
	}, [open, isMobile]);
	const [target, setTarget] = useState<ThreadSummary>();
	const [deleting, setDeleting] = useState(false);
	async function remove() {
		if (!target || !backend.remove) return;
		setDeleting(true);
		try {
			if ((await backend.remove(target.id)) === "busy") {
				notify({ kind: "error", text: labels.deleteBusy });
				return;
			}
			onDeleted?.(target.id);
			setTarget(undefined);
			refresh();
		} catch {
			notify({ kind: "error", text: labels.deleteFailed });
		} finally {
			setDeleting(false);
		}
	}
	return (
		<Sidebar aria-label={labels.historyLabel}>
			<SidebarHeader className="gap-4 p-4">
				<div className="px-1">
					<span className="inline-flex items-center gap-2.5 font-semibold tracking-tight text-lg">
						<agent.Mark className="size-8" />
						{agent.name}
					</span>
				</div>
				<Link
					href={newChatHref}
					className={buttonVariants({ variant: "outline", className: "min-h-10 justify-start" })}
					onClick={() => {
						setOpenMobile(false);
						onNewChat?.();
					}}
				>
					<Plus />
					{labels.newChat}
				</Link>
			</SidebarHeader>
			{/* The slot is always there (a fixed height), so a notice arriving never pushes the list down. */}
			<div className="mx-4 h-9 shrink-0">
				{data && data !== "unavailable" && data.running && (
					<div
						role="status"
						className="flex h-full items-center gap-2 rounded-xl bg-muted px-3 text-xs text-muted-foreground"
					>
						<Spinner className="size-3.5 shrink-0" />
						<span className="truncate">
							{data.running.thread ? labels.runningYours : labels.runningOther(data.running.by)}
						</span>
					</div>
				)}
			</div>
			<SidebarContent className="px-2">
				{!user || data === "unavailable" ? (
					<div className="px-3 py-3 text-xs text-muted-foreground">
						{labels.historyUnavailable}{" "}
						{user && backend.threads && (
							<button type="button" className="underline" onClick={refresh}>
								{labels.retry}
							</button>
						)}
					</div>
				) : !data ? (
					// The same group, heading and rows as the loaded list (same components, same heights).
					<SidebarGroup role="status" aria-label={labels.loadingConversations}>
						<SidebarGroupLabel>
							<Skeleton className="h-3 w-12" />
						</SidebarGroupLabel>
						<SidebarMenu>
							{[1, 2, 3, 4].map((n) => (
								<SidebarMenuItem key={n}>
									<SidebarMenuButton className="min-h-9 pr-9" render={<div />}>
										<Skeleton className="size-4 shrink-0 rounded-sm" />
										<Skeleton className="h-3.5 flex-1" />
									</SidebarMenuButton>
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroup>
				) : data.threads.length === 0 ? (
					<p className="px-3 py-3 text-xs text-muted-foreground">{labels.noConversations}</p>
				) : (
					grouped(data.threads, calendar).map(
						(threads, index) =>
							threads.length > 0 && (
								<SidebarGroup key={groups[index]}>
									<SidebarGroupLabel>{groups[index]}</SidebarGroupLabel>
									<SidebarMenu>
										{threads.map((thread) => {
											const title = thread.title || labels.untitledConversation;
											const href = hrefOf(thread.id);
											const active = activeThread === thread.id;
											return (
												<SidebarMenuItem key={thread.id}>
													<SidebarMenuButton
														className="min-h-9 pr-9"
														isActive={active}
														render={
															<Link
																href={href}
																aria-current={active ? "page" : undefined}
																onClick={() => setOpenMobile(false)}
															/>
														}
													>
														<MessageSquare />
														<span>{title}</span>
													</SidebarMenuButton>
													{backend.remove && (
														<DropdownMenu
															open={menuFor === thread.id}
															onOpenChange={(opened) => setMenuFor(opened ? thread.id : null)}
														>
															<DropdownMenuTrigger
																render={
																	<SidebarMenuAction aria-label={labels.threadOptions(title)} className="size-7" />
																}
															>
																<Ellipsis />
															</DropdownMenuTrigger>
															<DropdownMenuContent>
																<DropdownMenuItem variant="destructive" onClick={() => setTarget(thread)}>
																	<Trash2 />
																	{labels.delete}
																</DropdownMenuItem>
															</DropdownMenuContent>
														</DropdownMenu>
													)}
												</SidebarMenuItem>
											);
										})}
									</SidebarMenu>
								</SidebarGroup>
							),
					)
				)}
			</SidebarContent>
			<SidebarFooter className="gap-2 border-t p-3">
				{user && (
					<div className="flex min-w-0 items-center gap-2 px-1 text-sm font-medium">
						<Avatar>
							{user.image && <AvatarImage src={user.image} alt="" referrerPolicy="no-referrer" />}
							<AvatarFallback>{user.name.slice(0, 1).toLocaleUpperCase(labels.locale)}</AvatarFallback>
						</Avatar>
						<span className="truncate">{user.name}</span>
					</div>
				)}
				<div className="flex justify-between">
					{onToggleTheme && (
						<Button variant="ghost" size="icon" aria-label={labels.toggleTheme} onClick={onToggleTheme}>
							<Moon className="dark:hidden" />
							<Sun className="hidden dark:block" />
						</Button>
					)}
					{onSignOut && (
						<Button
							variant="ghost"
							onClick={async () => {
								try {
									await onSignOut();
								} catch {
									notify({ kind: "error", text: labels.signOutFailed });
								}
							}}
						>
							<LogOut />
							{labels.signOut}
						</Button>
					)}
				</div>
			</SidebarFooter>
			<AlertDialog
				open={Boolean(target)}
				onOpenChange={(open) => {
					if (!open && !deleting) setTarget(undefined);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{labels.deleteTitle}</AlertDialogTitle>
						<AlertDialogDescription>{labels.deleteDescription}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={deleting}>{labels.cancel}</AlertDialogCancel>
						<Button variant="destructive" disabled={deleting} onClick={remove}>
							{labels.delete}
						</Button>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Sidebar>
	);
}
