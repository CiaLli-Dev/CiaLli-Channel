import { cacheManager } from "./manager";
import { invalidateArticleInteractionAggregateFromRepository } from "@/server/repositories/article/interaction.repository";
import { invalidateArticleInteractionViewerStateFromRepository } from "@/server/repositories/article/interaction.repository";
import { invalidateDiaryInteractionAggregateFromRepository } from "@/server/repositories/diary/interaction.repository";
import { invalidateDiaryInteractionViewerStateFromRepository } from "@/server/repositories/diary/interaction.repository";

function normalizeKeyPart(value: unknown): string {
    return String(value ?? "").trim();
}

function buildArticleDetailKeys(
    id: string,
    shortId?: unknown,
    slug?: unknown,
): string[] {
    const keys = new Set<string>();
    const idKey = normalizeKeyPart(id);
    if (idKey) {
        keys.add(idKey);
    }
    const shortIdKey = normalizeKeyPart(shortId);
    if (shortIdKey) {
        keys.add(shortIdKey);
    }
    const slugKey = normalizeKeyPart(slug);
    if (slugKey) {
        keys.add(slugKey);
    }
    return Array.from(keys);
}

function buildDiaryDetailKeys(id: string, shortId?: unknown): string[] {
    const keys = [normalizeKeyPart(id)].filter(Boolean);
    const normalizedShortId = normalizeKeyPart(shortId);
    if (normalizedShortId) {
        keys.push(normalizedShortId);
    }
    return keys;
}

export function invalidateArticleMutationCaches(
    articleId: string,
    opts?: { shortId?: unknown; slug?: unknown },
): Promise<void>[] {
    return [
        cacheManager.invalidateByDomain("article-list"),
        cacheManager.invalidateByDomain("article-taxonomy"),
        cacheManager.invalidateByDomain("article-public"),
        ...buildArticleDetailKeys(articleId, opts?.shortId, opts?.slug).map(
            (key) => cacheManager.invalidate("article-detail", key),
        ),
        cacheManager.invalidateByDomain("mixed-feed"),
    ];
}

export function invalidateArticleSummaryCaches(
    articleId: string,
    opts?: { shortId?: unknown; slug?: unknown },
): Promise<void>[] {
    return [
        cacheManager.invalidateByDomain("article-list"),
        cacheManager.invalidateByDomain("article-public"),
        ...buildArticleDetailKeys(articleId, opts?.shortId, opts?.slug).map(
            (key) => cacheManager.invalidate("article-detail", key),
        ),
        cacheManager.invalidateByDomain("mixed-feed"),
    ];
}

export function invalidateDiaryMutationCaches(
    diaryId: string,
    opts?: { shortId?: unknown },
): Promise<void>[] {
    return [
        cacheManager.invalidateByDomain("diary-list"),
        cacheManager.invalidateByDomain("mixed-feed"),
        ...buildDiaryDetailKeys(diaryId, opts?.shortId).map((key) =>
            cacheManager.invalidate("diary-detail", key),
        ),
    ];
}

export function invalidateDiaryImageMutationCaches(
    diaryId: string,
    opts?: { shortId?: unknown },
): Promise<void>[] {
    return [
        cacheManager.invalidateByDomain("mixed-feed"),
        ...buildDiaryDetailKeys(diaryId, opts?.shortId).map((key) =>
            cacheManager.invalidate("diary-detail", key),
        ),
    ];
}

export function invalidateArticleCommentMutationCaches(
    articleId: string,
): Promise<void>[] {
    return [
        cacheManager.invalidate("article-detail", articleId),
        invalidateArticleInteractionAggregateFromRepository(articleId),
        cacheManager.invalidateByDomain("mixed-feed"),
    ];
}

export function invalidateDiaryCommentMutationCaches(
    diaryId: string,
    opts?: { shortId?: unknown },
): Promise<void>[] {
    return [
        ...buildDiaryDetailKeys(diaryId, opts?.shortId).map((key) =>
            cacheManager.invalidate("diary-detail", key),
        ),
        invalidateDiaryInteractionAggregateFromRepository(diaryId),
        cacheManager.invalidateByDomain("mixed-feed"),
    ];
}

export function invalidateAlbumMutationCaches(
    albumId: string,
): Promise<void>[] {
    return [
        cacheManager.invalidateByDomain("album-list"),
        cacheManager.invalidate("album-detail", albumId),
    ];
}

export function invalidateAlbumPhotoMutationCaches(
    albumId: string,
): Promise<void>[] {
    return [cacheManager.invalidate("album-detail", albumId)];
}

export function invalidateArticleLikeCaches(
    articleId: string,
    viewerId: string,
): Promise<void>[] {
    return [
        invalidateArticleInteractionAggregateFromRepository(articleId),
        invalidateArticleInteractionViewerStateFromRepository(
            articleId,
            viewerId,
        ),
        cacheManager.invalidateByDomain("mixed-feed"),
    ];
}

export function invalidateDiaryLikeCaches(
    diaryId: string,
    viewerId: string,
): Promise<void>[] {
    return [
        invalidateDiaryInteractionAggregateFromRepository(diaryId),
        invalidateDiaryInteractionViewerStateFromRepository(diaryId, viewerId),
        cacheManager.invalidateByDomain("mixed-feed"),
    ];
}
