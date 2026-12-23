"use client";
import {
	Archive,
	ArchiveRestore,
	ChevronDown,
	Ellipsis,
	LogOut,
	MessageSquare,
	Moon,
	Pencil,
	Plus,
	Search,
	Sun,
	Trash2,
} from "lucide-react";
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
import { Input } from "./ui/input.tsx";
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
function normalize(text: string) {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
function grouped(threads: ThreadSummary[], calendar: Intl.DateTimeFormat, query: string, untitled: string) {
	const now = new Date();
	const day = Date.parse(calendar.format(now));
	const result: ThreadSummary[][] = [[], [], [], [], []];
	for (const thread of threads) {
		if (query && !normalize(thread.title || untitled).includes(query)) continue;
		if (thread.archived) {
			result[4].push(thread);
			continue;
		}
		const delta = (day - Date.parse(calendar.format(new Date(thread.updatedAt)))) / 86_400_000;
		result[delta <= 0 ? 0 : delta === 1 ? 1 : delta < 7 ? 2 : 3].push(thread);
	}
	return result;
}

export function ChatShell(props: ChatShellProps) {
	const { backend } = useAgentChat();
	const hasUser = Boolean(props.user);
	const [data, setData] = useState<ThreadList | "unavailable">();
	const request = useRef(0);
	const refresh = useCallback(async () => {
		if (!hasUser || !backend.threads) return;
		const id = ++request.current;
		try {
			const next = await backend.threads();
			if (id === request.current) setData(next);
		} catch {
			if (id === request.current) setData("unavailable");
		}
	}, [hasUser, backend]);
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
				</SidebarProvider>
			</TooltipProvider>
		</ThreadsContext.Provider>
	);
}

function Navigation({
	children,
	brand,
	navigation,
	footer,
	onPick,
	fallbackTitle,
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
}: ChatShellProps & { data?: ThreadList | "unavailable"; refresh: () => void }) {
	const { agent, backend, labels, notify } = useAgentChat();
	const Link = HostLink ?? "a";
	const calendar = useMemo(
		() => new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }),
		[timeZone],
	);
	const groups = [labels.groupToday, labels.groupYesterday, labels.groupLastWeek, labels.groupOlder];
	const { setOpen, setOpenMobile, openMobile, open, isMobile } = useSidebar();
	const search = useRef<HTMLInputElement>(null);
	const [filter, setFilter] = useState("");
	const query = normalize(filter.trim());
	const threads = typeof data === "object" ? data.threads : undefined;
	const current = threads?.find((t) => t.id === activeThread);
	const sections = useMemo(
		() => grouped(threads ?? [], calendar, query, labels.untitledConversation),
		[threads, calendar, query, labels.untitledConversation],
	);
	const [expanded, setExpanded] = useState(false);
	const [dragging, setDragging] = useState<ThreadSummary>();
	const renameInput = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (current?.archived) setExpanded(true);
	}, [current?.archived]);
	useEffect(() => {
		function shortcut(e: KeyboardEvent) {
			if (
				!(e.metaKey || e.ctrlKey) ||
				e.key.toLowerCase() !== "k" ||
				document.querySelector('[aria-modal="true"]:not([data-slot="sheet-content"])')
			)
				return;
			e.preventDefault();
			if (isMobile) setOpenMobile(true);
			else setOpen(true);
			requestAnimationFrame(() => {
				search.current?.focus();
				search.current?.select();
			});
		}
		window.addEventListener("keydown", shortcut);
		return () => window.removeEventListener("keydown", shortcut);
	}, [isMobile, setOpen, setOpenMobile]);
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
	const [dialog, setDialog] = useState<{ thread: ThreadSummary; action: "delete" | "rename" }>();
	const [name, setName] = useState("");
	const [saving, setSaving] = useState(false);
	const [problem, setProblem] = useState("");
	const deleting = dialog?.action === "delete";
	async function save(thread: ThreadSummary, change?: { title: string } | { archived: boolean }) {
		if (saving) return;
		setSaving(true);
		setProblem("");
		const fail = (text: string) => (dialog ? setProblem(text) : notify({ kind: "error", text }));
		try {
			const result = change ? await backend.update?.(thread.id, change) : await backend.remove?.(thread.id);
			if (result === "busy") return fail(labels.deleteBusy);
			if (result === "deleted") onDeleted?.(thread.id);
			setDialog(undefined);
			refresh();
		} catch {
			fail(change ? labels.updateFailed : labels.deleteFailed);
		} finally {
			setSaving(false);
		}
	}
	function menu(thread: ThreadSummary) {
		return (
			<DropdownMenuContent>
				{backend.update && (
					<>
						<DropdownMenuItem
							disabled={saving}
							onClick={() => {
								setName(thread.title);
								setProblem("");
								setDialog({ thread, action: "rename" });
							}}
						>
							<Pencil />
							{labels.rename}
						</DropdownMenuItem>
						<DropdownMenuItem disabled={saving} onClick={() => save(thread, { archived: !thread.archived })}>
							{thread.archived ? <ArchiveRestore /> : <Archive />}
							{thread.archived ? labels.restore : labels.archive}
						</DropdownMenuItem>
					</>
				)}
				{backend.remove && (
					<DropdownMenuItem
						disabled={saving}
						variant="destructive"
						onClick={() => {
							setProblem("");
							setDialog({ thread, action: "delete" });
						}}
					>
						<Trash2 />
						{labels.delete}
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		);
	}
	const canManage = Boolean(backend.update || backend.remove);
	function start() {
		setFilter("");
		setOpenMobile(false);
		onNewChat?.();
	}
	const newChat = (
		<>
			<Plus />
			{labels.newChat}
		</>
	);
	return (
		<>
			<Sidebar aria-label={labels.historyLabel}>
				<SidebarHeader className="gap-3 px-4 pt-4 pb-1">
					{brand ?? (
						<div className="inline-flex items-center gap-2.5 px-1 text-lg font-semibold tracking-tight">
							<agent.Mark className="size-8" />
							{agent.name}
						</div>
					)}
					{newChatHref ? (
						<Link
							href={newChatHref}
							className={buttonVariants({ variant: "outline", className: "min-h-10 justify-start" })}
							onClick={start}
						>
							{newChat}
						</Link>
					) : (
						<Button variant="outline" className="min-h-10 justify-start" onClick={start}>
							{newChat}
						</Button>
					)}
					<div className="relative">
						<Search aria-hidden className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
						<Input
							ref={search}
							type="search"
							aria-label={labels.searchThreads}
							placeholder={labels.searchThreads}
							className="h-9 pl-9"
							value={filter}
							onChange={(e) => setFilter(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Escape" && filter) {
									e.stopPropagation();
									setFilter("");
								}
								if (e.key === "Enter" && query)
									e.currentTarget
										.closest("[data-sidebar=sidebar], [data-slot=sidebar-container]")
										?.querySelector<HTMLElement>("[data-thread-result]")
										?.click();
							}}
						/>
					</div>
					{data && data !== "unavailable" && data.running && (
						<div
							role="status"
							className="flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground"
						>
							<Spinner className="size-3.5 shrink-0" />
							<span className="truncate">
								{data.running.thread ? labels.runningYours : labels.runningOther(data.running.by)}
							</span>
						</div>
					)}
				</SidebarHeader>
				<SidebarContent className="px-2">
					{!query &&
						navigation?.map(({ label, items }) => (
							<SidebarGroup key={label ?? ""} className="py-0">
								{label && <SidebarGroupLabel>{label}</SidebarGroupLabel>}
								<SidebarMenu>
									{items.map((item) => (
										<SidebarMenuItem key={item.href}>
											<SidebarMenuButton
												isActive={item.active}
												render={<Link href={item.href} aria-current={item.active ? "page" : undefined} />}
											>
												{item.icon}
												<span>{item.label}</span>
											</SidebarMenuButton>
										</SidebarMenuItem>
									))}
								</SidebarMenu>
							</SidebarGroup>
						))}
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
					) : !sections.some((section) => section.length) ? (
						<p role="status" className="px-3 py-3 text-xs text-muted-foreground">
							{labels.noMatches}
						</p>
					) : (
						sections.map((section, index) => {
							const archive = index === 4;
							const drop = dragging && !!dragging.archived !== archive;
							if (!section.length && !(drop && (archive || index === 0))) return null;
							return (
								<SidebarGroup
									key={groups[index] ?? "archive"}
									className={drop ? "rounded-xl bg-sidebar-accent py-0 ring-1 ring-ring" : "py-0"}
									onDragOver={drop ? (event) => event.preventDefault() : undefined}
									onDrop={
										drop
											? (event) => {
													event.preventDefault();
													if (dragging) void save(dragging, { archived: archive });
													setDragging(undefined);
												}
											: undefined
									}
								>
									{archive ? (
										<SidebarGroupLabel
											render={
												<button
													type="button"
													className="w-full gap-2"
													aria-expanded={expanded || !!query}
													disabled={!!query}
													onClick={() => setExpanded(!expanded)}
												/>
											}
										>
											<Archive />
											{labels.archivedThreads(section.length)}
											<ChevronDown className="ml-auto" />
										</SidebarGroupLabel>
									) : (
										<SidebarGroupLabel>{groups[index]}</SidebarGroupLabel>
									)}
									{(!archive || expanded || query) && (
										<SidebarMenu>
											{section.map((thread) => {
												const title = thread.title || labels.untitledConversation;
												const active = activeThread === thread.id;
												return (
													<SidebarMenuItem key={thread.id}>
														<SidebarMenuButton
															className="min-h-9 pr-9"
															isActive={active}
															data-thread-result=""
															aria-current={active ? "page" : undefined}
															render={hrefOf ? <Link href={hrefOf(thread.id)} /> : undefined}
															draggable={!!backend.update}
															onDragStart={(event) => {
																event.dataTransfer.setData("application/x-agent-chat-thread", thread.id);
																setDragging(thread);
															}}
															onDragEnd={() => setDragging(undefined)}
															onClick={() => {
																setOpenMobile(false);
																setFilter("");
																onPick?.(thread.id);
															}}
														>
															<MessageSquare />
															<span>{title}</span>
														</SidebarMenuButton>
														{canManage && (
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
																{menu(thread)}
															</DropdownMenu>
														)}
													</SidebarMenuItem>
												);
											})}
										</SidebarMenu>
									)}
								</SidebarGroup>
							);
						})
					)}
				</SidebarContent>
				<SidebarFooter className="gap-2 border-t p-3">
					{footer ??
						(user && (
							<div className="flex min-w-0 items-center gap-2 px-1 text-sm font-medium">
								<Avatar>
									{user.image && <AvatarImage src={user.image} alt="" referrerPolicy="no-referrer" />}
									<AvatarFallback>{user.name.slice(0, 1).toLocaleUpperCase(labels.locale)}</AvatarFallback>
								</Avatar>
								<span className="truncate">{user.name}</span>
							</div>
						))}
					{(onToggleTheme || onSignOut) && (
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
					)}
				</SidebarFooter>
			</Sidebar>
			<SidebarInset className="min-w-0 overflow-hidden">
				<header className="flex h-15 shrink-0 items-center gap-3 border-b px-3 md:px-6">
					<SidebarTrigger aria-label={labels.openConversations} className="size-11" />
					{fallbackTitle === undefined ? (
						<span className="text-sm font-semibold tracking-tight md:hidden">{agent.name}</span>
					) : current && canManage ? (
						<DropdownMenu>
							<DropdownMenuTrigger render={<Button variant="ghost" className="min-w-0 max-w-xl" />}>
								<span className="truncate">{current.title || fallbackTitle}</span>
								{current.archived && <span className="text-xs text-muted-foreground">{labels.archived}</span>}
								<ChevronDown />
							</DropdownMenuTrigger>
							{menu(current)}
						</DropdownMenu>
					) : (
						<span className="truncate text-sm font-medium">{current?.title || fallbackTitle}</span>
					)}
				</header>
				{children}
			</SidebarInset>
			<AlertDialog
				open={!!dialog}
				onOpenChange={(open) => {
					if (!open && !saving) setDialog(undefined);
				}}
			>
				<AlertDialogContent initialFocus={deleting ? undefined : renameInput}>
					<form
						className="grid gap-4"
						onSubmit={(e) => {
							e.preventDefault();
							if (dialog && (deleting || name.trim()))
								void save(dialog.thread, deleting ? undefined : { title: name.trim() });
						}}
					>
						<AlertDialogHeader>
							<AlertDialogTitle>{deleting ? labels.deleteTitle : labels.renameTitle}</AlertDialogTitle>
							{deleting && <AlertDialogDescription>{labels.deleteDescription}</AlertDialogDescription>}
						</AlertDialogHeader>
						{deleting ? (
							<p className="truncate text-sm">{dialog?.thread.title || labels.untitledConversation}</p>
						) : (
							<Input
								ref={renameInput}
								aria-label={labels.renameTitle}
								value={name}
								onChange={(event) => setName(event.target.value)}
								maxLength={80}
							/>
						)}
						{problem && (
							<p role="alert" className="text-sm text-destructive-text">
								{problem}
							</p>
						)}
						<AlertDialogFooter>
							<AlertDialogCancel type="button" disabled={saving}>
								{labels.cancel}
							</AlertDialogCancel>
							<Button
								type="submit"
								variant={deleting ? "destructive" : "default"}
								disabled={saving || (!deleting && (!name.trim() || name.trim() === dialog?.thread.title))}
							>
								{deleting ? labels.delete : labels.saveTitle}
							</Button>
						</AlertDialogFooter>
					</form>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
