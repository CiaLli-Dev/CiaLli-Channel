import type { APIContext } from "astro";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createMemberAccess } from "@/__tests__/helpers/mock-access";
import {
    createMockAPIContext,
    parseResponseJson,
} from "@/__tests__/helpers/mock-api-context";
import { mockArticle } from "@/__tests__/helpers/mock-data";

vi.mock("@/server/directus/client", () => ({
    readMany: vi.fn(),
    createOne: vi.fn(),
    updateOne: vi.fn(),
    deleteOne: vi.fn(),
    deleteDirectusFile: vi.fn(),
    updateDirectusFileMetadata: vi.fn(),
}));

vi.mock("@/server/cache/manager", () => ({
    cacheManager: {
        invalidate: vi.fn(),
        invalidateByDomain: vi.fn(),
    },
}));

vi.mock("@/server/utils/short-id", () => ({
    createWithShortId: vi.fn(),
}));

vi.mock("@/server/markdown/render", () => ({
    renderMarkdown: vi.fn().mockResolvedValue("<p>preview</p>"),
}));

vi.mock("@/server/api/v1/shared/file-cleanup", () => ({
    collectArticleCommentCleanupCandidates: vi.fn().mockResolvedValue({
        candidateFileIds: [],
        ownerUserIds: [],
    }),
    normalizeDirectusFileId: vi.fn((value: unknown) => {
        if (!value) {
            return null;
        }
        return typeof value === "string" ? value || null : null;
    }),
    extractDirectusAssetIdsFromMarkdown: vi.fn(() => []),
    mergeDirectusFileCleanupCandidates: vi.fn(
        (
            ...groups: Array<{
                candidateFileIds: string[];
                ownerUserIds: string[];
            }>
        ) => ({
            candidateFileIds: groups.flatMap((group) => group.candidateFileIds),
            ownerUserIds: groups.flatMap((group) => group.ownerUserIds),
        }),
    ),
}));

vi.mock("@/server/api/v1/me/_helpers", () => ({
    deleteFileReferencesForOwner: vi.fn().mockResolvedValue(0),
    detachManagedFiles: vi.fn().mockResolvedValue([]),
    renderMeMarkdownPreview: vi.fn().mockResolvedValue("<p>preview</p>"),
    bindFileOwnerToUser: vi.fn().mockResolvedValue(undefined),
    syncManagedFileBinding: vi.fn().mockResolvedValue({
        attachedFileIds: [],
        detachedFileIds: [],
        nextFileIds: [],
    }),
    syncMarkdownFileLifecycle: vi.fn().mockResolvedValue({
        attachedFileIds: [],
        detachedFileIds: [],
        nextFileIds: [],
    }),
    syncMarkdownFilesToVisibility: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/server/files/file-detach-jobs", () => ({
    enqueueFileDetachJob: vi.fn().mockResolvedValue({
        jobId: "detach-job-1",
        status: "pending",
        candidateFileIds: [],
    }),
}));

vi.mock("@/server/files/resource-lifecycle", () => ({
    resourceLifecycle: {
        releaseOwnerResources: vi.fn().mockResolvedValue({
            jobId: "release-job-1",
            status: "pending",
            candidateFileIds: [],
            deletedReferences: 0,
        }),
    },
}));

vi.mock("@/server/application/shared/search-index", () => ({
    searchIndex: {
        remove: vi.fn().mockResolvedValue(undefined),
    },
}));

import {
    deleteDirectusFile,
    deleteOne,
    readMany,
} from "@/server/directus/client";
import { extractDirectusAssetIdsFromMarkdown } from "@/server/api/v1/shared/file-cleanup";
import { resourceLifecycle } from "@/server/files/resource-lifecycle";
import { handleMyArticles } from "@/server/application/me/articles.service";

const mockedDeleteDirectusFile = vi.mocked(deleteDirectusFile);
const mockedDeleteOne = vi.mocked(deleteOne);
const mockedReadMany = vi.mocked(readMany);
const mockedExtractDirectusAssetIdsFromMarkdown = vi.mocked(
    extractDirectusAssetIdsFromMarkdown,
);
const mockedReleaseOwnerResources = vi.mocked(
    resourceLifecycle.releaseOwnerResources,
);

beforeEach(() => {
    vi.clearAllMocks();
});

describe("DELETE /me/articles/:id", () => {
    it("删除成功", async () => {
        const article = mockArticle({ author_id: "user-1", cover_file: null });
        mockedReadMany
            .mockResolvedValueOnce([article])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([]);
        mockedDeleteOne.mockResolvedValue(undefined as never);

        const ctx = createMockAPIContext({
            method: "DELETE",
            url: "http://localhost:4321/api/v1/me/articles/article-1",
        });
        const access = createMemberAccess();

        const res = await handleMyArticles(
            ctx as unknown as APIContext,
            access,
            ["articles", "article-1"],
        );

        expect(res.status).toBe(200);
        expect(
            mockedReleaseOwnerResources.mock.invocationCallOrder[0],
        ).toBeLessThan(mockedDeleteOne.mock.invocationCallOrder[0] ?? 0);
        const body = await parseResponseJson<{
            ok: boolean;
            id: string;
        }>(res);
        expect(body.ok).toBe(true);
        expect(body.id).toBe("article-1");
    });

    it("非 owner → 404", async () => {
        mockedReadMany.mockResolvedValue([]);

        const ctx = createMockAPIContext({
            method: "DELETE",
            url: "http://localhost:4321/api/v1/me/articles/article-1",
        });
        const access = createMemberAccess();

        const res = await handleMyArticles(
            ctx as unknown as APIContext,
            access,
            ["articles", "article-1"],
        );

        expect(res.status).toBe(404);
    });

    it("outbox 创建失败时不删除业务记录", async () => {
        mockedReadMany
            .mockResolvedValueOnce([
                mockArticle({ id: "article-1", author_id: "user-1" }),
            ])
            .mockResolvedValueOnce([]);
        mockedReleaseOwnerResources.mockRejectedValueOnce(
            new Error("outbox failed"),
        );

        const ctx = createMockAPIContext({
            method: "DELETE",
            url: "http://localhost:4321/api/v1/me/articles/article-1",
        });
        const access = createMemberAccess();

        await expect(
            handleMyArticles(ctx as unknown as APIContext, access, [
                "articles",
                "article-1",
            ]),
        ).rejects.toThrow("outbox failed");
        expect(mockedDeleteOne).not.toHaveBeenCalled();
    });

    it("删除正文时忽略纯文本 UUID", async () => {
        mockedReadMany
            .mockResolvedValueOnce([
                mockArticle({
                    id: "article-1",
                    author_id: "user-1",
                    body_markdown:
                        "victim 6dc1edf9-a1f8-4191-bbe2-0fa6ff02ff69",
                }),
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([]);
        mockedDeleteOne.mockResolvedValue(undefined as never);
        mockedExtractDirectusAssetIdsFromMarkdown.mockReturnValue([]);

        const ctx = createMockAPIContext({
            method: "DELETE",
            url: "http://localhost:4321/api/v1/me/articles/article-1",
        });
        const access = createMemberAccess();

        const res = await handleMyArticles(
            ctx as unknown as APIContext,
            access,
            ["articles", "article-1"],
        );

        expect(res.status).toBe(200);
        expect(mockedReleaseOwnerResources).toHaveBeenCalledWith({
            ownerCollection: "app_articles",
            ownerId: "article-1",
        });
        expect(mockedDeleteDirectusFile).not.toHaveBeenCalled();
    });

    it("删除时不会同步触发文件补偿清理", async () => {
        const articleFileId = "11111111-2222-3333-9444-555555555555";
        mockedReadMany
            .mockResolvedValueOnce([
                mockArticle({
                    id: "article-1",
                    author_id: "user-1",
                    body_markdown: `![article](/api/v1/public/assets/${articleFileId})`,
                }),
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([]);
        mockedDeleteOne.mockResolvedValue(undefined as never);
        mockedExtractDirectusAssetIdsFromMarkdown.mockReturnValue([
            articleFileId,
        ]);

        const ctx = createMockAPIContext({
            method: "DELETE",
            url: "http://localhost:4321/api/v1/me/articles/article-1",
        });
        const access = createMemberAccess();

        const res = await handleMyArticles(
            ctx as unknown as APIContext,
            access,
            ["articles", "article-1"],
        );

        expect(res.status).toBe(200);
        expect(mockedReleaseOwnerResources).toHaveBeenCalledWith({
            ownerCollection: "app_articles",
            ownerId: "article-1",
        });
        expect(mockedDeleteDirectusFile).not.toHaveBeenCalled();
    });
});

describe("路由 fallback", () => {
    it("未知路径 → 404", async () => {
        const ctx = createMockAPIContext({
            method: "GET",
            url: "http://localhost:4321/api/v1/me/articles/a/b/c",
        });
        const access = createMemberAccess();

        const res = await handleMyArticles(
            ctx as unknown as APIContext,
            access,
            ["articles", "a", "b", "c"],
        );

        expect(res.status).toBe(404);
    });
});
