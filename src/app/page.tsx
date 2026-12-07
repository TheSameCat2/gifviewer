import Link from "next/link";
import { FolderIcon, ListFilterIcon, SettingsIcon, SparklesIcon } from "lucide-react";
import { getConfig } from "@/lib/config";
import { getRootFolder, getFolderById, getFolderChildren, getMediaGridItems, getMediaCountByFolder, getAdjacentMediaIds, getAdjacentSearchMediaIds, getMediaPageForFolderItem, getMediaPageForSearchItem, getFolderBreadcrumbs, hasFolders, getAllFolders, searchMediaGridItems } from "@/lib/db/folders";
import { getMediaById, getTagsForMedia } from "@/lib/db/media";
import { getAllTags } from "@/lib/db/media";
import { FolderTree } from "@/components/gallery/FolderTree";
import { MediaGrid } from "@/components/gallery/MediaGrid";
import { FullscreenViewer } from "@/components/gallery/FullscreenViewer";
import { ScanLibraryButton } from "@/components/gallery/ScanLibraryButton";
import { FilterModeClient } from "@/components/gallery/FilterModeClient";
import { ScrollToTop } from "@/components/gallery/ScrollToTop";
import { Button } from "@/components/ui/button";
import { PAGE_SIZE, galleryHref } from "@/lib/gallery";

// Force dynamic rendering to prevent build-time DB access and allow env vars
export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ folder?: string; media?: string; page?: string; filter?: string; tags?: string; rating?: string }>;
}

export default async function GalleryPage({ searchParams }: PageProps) {
  const { folder: folderParam, media: mediaParam, page: pageParam, filter: filterParam, tags: tagsParam, rating: ratingParam } = await searchParams;
  const config = getConfig();

  // Parse folder ID safely
  let selectedFolderId: number | null = null;
  if (folderParam !== undefined) {
    const parsed = parseInt(folderParam, 10);
    if (!isNaN(parsed) && parsed > 0) {
      selectedFolderId = parsed;
    }
  }

  // Determine selected folder
  const rootFolder = getRootFolder();
  let selectedFolder = selectedFolderId ? getFolderById(selectedFolderId) : null;

  // If folder param exists but folder not found, fall back to root
  if (selectedFolderId !== null && selectedFolder === null) {
    selectedFolderId = null;
  }

  // Fall back to root folder if no folder selected
  if (selectedFolder === null && rootFolder !== null) {
    selectedFolder = rootFolder;
    selectedFolderId = rootFolder.id;
  }

  // Parse media ID safely
  let selectedMediaId: number | null = null;
  if (mediaParam !== undefined) {
    const parsed = parseInt(mediaParam, 10);
    if (!isNaN(parsed) && parsed > 0) {
      selectedMediaId = parsed;
    }
  }

  // Load selected media first (needed for page derivation)
  const selectedMedia = selectedMediaId ? getMediaById(selectedMediaId) : null;
  const selectedMediaTags = selectedMedia ? getTagsForMedia(selectedMedia.id) : [];

  // Parse page param (used for media navigation context only)
  let requestedPage = 1;
  if (pageParam !== undefined) {
    const parsed = parseInt(pageParam, 10);
    if (!isNaN(parsed) && parsed >= 1) {
      requestedPage = parsed;
    }
  }

  // Load content for selected folder
  const childFolders = selectedFolder ? getFolderChildren(selectedFolder.id) : [];
  const totalMediaCount = selectedFolder ? getMediaCountByFolder(selectedFolder.id) : 0;
  const totalPages = Math.max(1, Math.ceil(totalMediaCount / PAGE_SIZE));

  // Hydrate only the first page server-side; client infinite-scroll fetches the rest
  const ssrLimit = PAGE_SIZE;

  // Fetch initial media list: exactly one page (grid-optimized columns only)
  const initialMediaItems = selectedFolder
    ? getMediaGridItems(selectedFolder.id, ssrLimit, 0)
    : [];

  const breadcrumbs = selectedFolderId ? getFolderBreadcrumbs(selectedFolderId) : [];

  // Parse filter state from search params (needed before next/prev hrefs)
  const isFilterMode = filterParam === "1";
  const activeTags = tagsParam
    ? tagsParam.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  const activeRating = ratingParam ? Math.max(0, Math.min(5, parseInt(ratingParam, 10) || 0)) : 0;
  const filterState = isFilterMode ? { tags: activeTags, rating: activeRating } : undefined;
  const searchOptions = {
    folderId: selectedFolderId,
    minRating: activeRating,
    tagIds: activeTags,
  };
  const hasActiveFilters = activeTags.length > 0 || activeRating > 0;

  // If a selected media item belongs to the current list, derive its page
  const selectedMediaPage = selectedMedia
    ? isFilterMode && hasActiveFilters
      ? getMediaPageForSearchItem(selectedMediaId!, PAGE_SIZE, searchOptions) ?? requestedPage
      : selectedFolderId !== null && selectedMedia.folder_id === selectedFolderId
        ? getMediaPageForFolderItem(selectedFolderId, selectedMediaId!, PAGE_SIZE) ?? requestedPage
        : null
    : null;

  // Compute previousHref/nextHref for fullscreen navigation
  let previousHref: string | null = null;
  let nextHref: string | null = null;
  if (selectedMedia && selectedFolderId !== null) {
    const { previousId, nextId } =
      isFilterMode && hasActiveFilters
        ? getAdjacentSearchMediaIds(selectedMediaId!, searchOptions)
        : getAdjacentMediaIds(selectedFolderId, selectedMediaId!);

    if (previousId !== null) {
      const prevPage = isFilterMode && hasActiveFilters
        ? getMediaPageForSearchItem(previousId, PAGE_SIZE, searchOptions) ?? 1
        : getMediaPageForFolderItem(selectedFolderId, previousId, PAGE_SIZE) ?? 1;
      previousHref = galleryHref({
        folderId: selectedFolderId,
        page: prevPage,
        mediaId: previousId,
        filter: filterState,
      });
    }

    if (nextId !== null) {
      const nextPage = isFilterMode && hasActiveFilters
        ? getMediaPageForSearchItem(nextId, PAGE_SIZE, searchOptions) ?? 1
        : getMediaPageForFolderItem(selectedFolderId, nextId, PAGE_SIZE) ?? 1;
      nextHref = galleryHref({
        folderId: selectedFolderId,
        page: nextPage,
        mediaId: nextId,
        filter: filterState,
      });
    }
  }

  // backHref points to the selected media's page (or the requested page as fallback)
  const backHref = selectedFolderId !== null
    ? galleryHref({
        folderId: selectedFolderId,
        page: selectedMediaPage ?? requestedPage,
        filter: filterState,
      })
    : "/";

  const libraryExists = hasFolders();

  // Build folder options for move controls (only needed when fullscreen is open)
  const folderOptions = selectedMedia
    ? getAllFolders().map((f) => ({
        id: f.id,
        name: f.name || "/",
        path: f.path,
      }))
    : [];

  // Get all available tags (only needed in filter mode)
  const allTags = isFilterMode ? getAllTags() : [];

  // Filter-mode data: hydrate only one page server-side (grid-optimized columns only)
  let filterInitialItems: import("@/lib/db/media").MediaGridItem[] = [];
  let filterTotalCount = 0;
  if (isFilterMode && hasActiveFilters) {
    const raw = searchMediaGridItems({
      ...searchOptions,
      limit: ssrLimit,
      offset: 0,
    });
    filterInitialItems = raw.items;
    filterTotalCount = raw.totalCount;
  }

  return (
    <div className="flex min-h-screen flex-col">
      {/* Header */}
      <header className="border-b bg-card/80 px-6 py-4 backdrop-blur-md">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="font-heading text-2xl font-bold tracking-tight">
            {config.appName}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <ScanLibraryButton currentFolder={selectedFolderId?.toString()} />
            {selectedFolderId !== null && (
              <Button
                variant={isFilterMode ? "secondary" : "outline"}
                size="sm"
                render={<a href={`/?filter=1&folder=${selectedFolderId}`} />}
              >
                <ListFilterIcon data-icon="inline-start" />
                Filter
              </Button>
            )}
            <Button variant="outline" size="sm" render={<Link href="/ai" />}>
              <SparklesIcon data-icon="inline-start" />
              AI Tagging
            </Button>
            <Button variant="outline" size="sm" render={<Link href="/settings" />}>
              <SettingsIcon data-icon="inline-start" />
              Settings
            </Button>
          </div>
        </div>
      </header>

      {/* Fullscreen viewer overlay */}
      {selectedMedia && (
        <FullscreenViewer
          key={`${selectedMedia.id}:${selectedMedia.folder_id ?? ""}`}
          item={selectedMedia}
          backHref={backHref}
          previousHref={previousHref}
          nextHref={nextHref}
          initialTags={selectedMediaTags}
          folderOptions={folderOptions}
        />
      )}

      {/* Main content */}
      <div className="flex flex-1">
        {/* Sidebar */}
        <aside className="w-64 shrink-0 border-r bg-sidebar/80 p-4 text-sidebar-foreground backdrop-blur-sm">
          <FolderTree selectedId={selectedFolderId ?? undefined} />
        </aside>

        {/* Main area */}
        <main className="flex-1 overflow-auto p-6">
          {/* Breadcrumbs */}
          {breadcrumbs.length > 0 && (
            <nav className="mb-6 flex items-center gap-2 text-sm text-muted-foreground">
              <Link href="/" className="hover:text-foreground">
                /
              </Link>
              {breadcrumbs.map((crumb, i) => (
                <span key={crumb.id} className="flex items-center gap-2">
                  <span className="opacity-50">/</span>
                  {i === breadcrumbs.length - 1 ? (
                    <span className="font-medium text-foreground">
                      {crumb.name || "Root"}
                    </span>
                  ) : (
                    <Link href={`/?folder=${crumb.id}`} className="hover:text-foreground">
                      {crumb.name || "Root"}
                    </Link>
                  )}
                </span>
              ))}
              {isFilterMode && (
                <span className="flex items-center gap-2">
                  <span className="opacity-50">/</span>
                  <span className="font-medium text-primary">Filtered Results</span>
                </span>
              )}
            </nav>
          )}

          {!libraryExists ? (
            /* Empty state: library not scanned */
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <div className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <FolderIcon className="size-8" />
              </div>
              <h2 className="mb-2 font-heading text-xl font-semibold">
                Library not scanned
              </h2>
              <p className="mb-8 max-w-md text-muted-foreground">
                Scan your media library to index folders and files. The folder tree will
                appear here once scanning is complete.
              </p>
              <ScanLibraryButton />
            </div>
          ) : isFilterMode ? (
            /* Filter mode: show filter bar + results */
            <>
              <FilterModeClient
                folderId={selectedFolderId ?? 0}
                allTags={allTags}
                activeTags={activeTags}
                activeRating={activeRating}
                isFilterMode={isFilterMode}
              />
              {filterTotalCount === 0 ? (
                <div className="flex flex-col items-center justify-center py-24 text-center">
                  <div className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                    <ListFilterIcon className="size-8" />
                  </div>
                  <h2 className="mb-2 font-heading text-xl font-semibold">
                    No matching media
                  </h2>
                  <p className="max-w-md text-muted-foreground">
                    No media items match the current filters in this folder or its subfolders.
                  </p>
                </div>
              ) : (
                <>
                  <div className="mb-4 flex items-center justify-between">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                      Media ({filterTotalCount})
                    </h2>
                  </div>
                  <MediaGrid
                    initialItems={filterInitialItems}
                    folderId={selectedFolderId ?? 0}
                    initialLoadedPages={1}
                    totalCount={filterTotalCount}
                    pageSize={PAGE_SIZE}
                    isFilterMode={true}
                    filterTags={activeTags}
                    filterRating={activeRating}
                  />
                </>
              )}
            </>
          ) : selectedFolder === null ? (
            /* Empty state: no folder selected (shouldn't normally happen with root fallback) */
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <p className="text-muted-foreground">Select a folder to view media.</p>
            </div>
          ) : childFolders.length === 0 && initialMediaItems.length === 0 ? (
            /* Empty state: folder is empty */
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <div className="mb-6 flex size-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                <FolderIcon className="size-8" />
              </div>
              <h2 className="mb-2 font-heading text-xl font-semibold">
                This folder is empty
              </h2>
              <p className="max-w-md text-muted-foreground">
                No subfolders or media files were found in this location.
              </p>
            </div>
          ) : (
            <>
              {/* Subfolder cards */}
              {childFolders.length > 0 && (
                <section className="mb-8">
                  <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                    Subfolders
                  </h2>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {childFolders.map((child) => (
                      <Link
                        key={child.id}
                        href={`/?folder=${child.id}`}
                        className="flex items-center gap-3 rounded-xl border bg-card/70 px-4 py-3 transition-colors hover:border-primary/40 hover:bg-accent"
                      >
                        <FolderIcon className="size-5 shrink-0 text-muted-foreground" />
                        <span className="truncate text-sm font-medium">
                          {child.name || "Root"}
                        </span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {/* Media grid with infinite scroll */}
              {initialMediaItems.length > 0 && (
                <section>
                  <div className="mb-4 flex items-center justify-between">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                      Media ({totalMediaCount})
                    </h2>
                    {totalPages > 1 && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span>Showing {PAGE_SIZE} per page</span>
                      </div>
                    )}
                  </div>
                  <MediaGrid
                    initialItems={initialMediaItems}
                    folderId={selectedFolderId ?? 0}
                    initialLoadedPages={1}
                    totalCount={totalMediaCount}
                    pageSize={PAGE_SIZE}
                  />
                </section>
              )}
            </>
          )}
          <ScrollToTop />
        </main>
      </div>
    </div>
  );
}
