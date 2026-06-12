import type { APIContext } from "astro";

import type { AppDiary } from "@/types/app";
import { assertCan, assertOwnerOrAdmin } from "@/server/auth/acl";
import { awaitCacheInvalidations } from "@/server/cache/invalidation";
import { invalidateDiaryCommentMutationCaches } from "@/server/cache/invalidation-manifest";
import { parseJsonBody } from "@/server/api/utils";
import { validateBody } from "@/server/api/validate";
import { CreateCommentSchema, UpdateCommentSchema } from "@/server/api/schemas";
import { AppError } from "@/server/api/errors";
import { fail, ok } from "@/server/api/response";
import { readOneById, updateOne } from "@/server/directus/client";
import { requireAccess } from "@/server/api/v1/shared/auth";
import { loadPublicDiaryByIdFromRepository } from "@/server/repositories/public/loaders.repository";
import { withServiceRepositoryContext } from "@/server/repositories/directus/scope";
import {
    buildCommentUpdatePayload,
    buildDecoratedCommentTree,
    collectCommentDeletionTargets,
    createDiaryComment,
    deleteCollectedCommentTargets,
    loadPaginatedComments,
    parseCommentPagination,
    renderCommentItem,
    validateReplyParent,
} from "@/server/api/v1/comments-shared";
import {
    syncMarkdownFileLifecycle,
    syncMarkdownFilesToVisibility,
} from "@/server/api/v1/me/_helpers";
import { resourceLifecycle } from "@/server/files/resource-lifecycle";
import { searchIndex } from "@/server/application/shared/search-index";

async function loadVisibleDiaryForComments(
    diaryId: string,
): Promise<AppDiary | null> {
    return await withServiceRepositoryContext(async () => {
        try {
            return await loadPublicDiaryByIdFromRepository(diaryId);
        } catch (error) {
            if (
                error instanceof AppError &&
                (error.status === 403 || error.status === 404)
            ) {
                return null;
            }
            throw error;
        }
    });
}

async function getDiaryCommentList(
    context: APIContext,
    diaryId: string,
): Promise<Response> {
    const diary = await loadVisibleDiaryForComments(diaryId);
    if (!diary) {
        return fail("日记不存在", 404);
    }

    const pagination = parseCommentPagination(context.url);
    const pagedComments = await loadPaginatedComments(
        "app_diary_comments",
        "diary_id",
        diaryId,
        pagination,
    );
    const tree = await buildDecoratedCommentTree(
        context,
        pagedComments.comments,
        "app_diary_comment_likes",
        "diary",
    );
    return ok({
        items: tree,
        total: pagedComments.totalTopLevel,
        total_top_level: pagedComments.totalTopLevel,
        page: pagedComments.page,
        limit: pagedComments.limit,
        has_more: pagedComments.hasMore,
    });
}

async function createDiaryCommentForEntry(
    context: APIContext,
    diaryId: string,
): Promise<Response> {
    const required = await requireAccess(context);
    if ("response" in required) {
        return required.response;
    }
    const access = required.access;
    assertCan(access, "can_comment_diaries");

    const diary = await loadVisibleDiaryForComments(diaryId);
    if (!diary) {
        return fail("日记不存在或不可见", 404);
    }
    if (!diary.allow_comments) {
        return fail("该日记已关闭评论", 403);
    }

    const body = await parseJsonBody(context.request);
    const input = validateBody(CreateCommentSchema, body);
    if (input.parent_id) {
        const parentValidationError = await validateReplyParent(
            "app_diary_comments",
            input.parent_id,
            diaryId,
            "diary_id",
        );
        if (parentValidationError) {
            return parentValidationError;
        }
    }

    const created = (await createDiaryComment(
        diaryId,
        access.user.id,
        input,
    )) as {
        body: string;
        is_public: boolean;
    } & Awaited<ReturnType<typeof createDiaryComment>>;
    await syncMarkdownFilesToVisibility(
        created.body,
        access.user.id,
        created.is_public ? "public" : "private",
        {
            ownerCollection: "app_diary_comments",
            ownerId: created.id,
            ownerField: "body",
            referenceKind: "markdown_asset",
        },
    );
    await awaitCacheInvalidations(
        invalidateDiaryCommentMutationCaches(String(diary.id), {
            shortId: diary.short_id,
        }),
        { label: "comments-diary#create" },
    );
    return ok({
        item: await renderCommentItem(created),
    });
}

async function patchDiaryComment(
    context: APIContext,
    commentId: string,
): Promise<Response> {
    const required = await requireAccess(context);
    if ("response" in required) {
        return required.response;
    }
    const access = required.access;
    const comment = await readOneById("app_diary_comments", commentId);
    if (!comment) {
        return fail("评论不存在", 404);
    }
    assertOwnerOrAdmin(access, comment.author_id);

    const body = await parseJsonBody(context.request);
    const input = validateBody(UpdateCommentSchema, body);
    const payload = buildCommentUpdatePayload(input);
    const updated = await updateOne("app_diary_comments", commentId, payload);
    if (input.body !== undefined || input.is_public !== undefined) {
        await syncMarkdownFileLifecycle({
            previousMarkdown: comment.body,
            nextMarkdown: input.body ?? updated.body,
            userId: comment.author_id,
            visibility:
                (input.is_public ?? updated.is_public) ? "public" : "private",
            reference: {
                ownerCollection: "app_diary_comments",
                ownerId: commentId,
                ownerField: "body",
                referenceKind: "markdown_asset",
            },
        });
    }
    const diary = await readOneById("app_diaries", comment.diary_id, {
        fields: ["id", "short_id"],
    });
    await awaitCacheInvalidations(
        invalidateDiaryCommentMutationCaches(comment.diary_id, {
            shortId: diary?.short_id,
        }),
        { label: "comments-diary#patch" },
    );
    return ok({
        item: await renderCommentItem(updated),
    });
}

async function deleteDiaryComment(
    context: APIContext,
    commentId: string,
): Promise<Response> {
    const required = await requireAccess(context);
    if ("response" in required) {
        return required.response;
    }
    const access = required.access;
    const comment = await readOneById("app_diary_comments", commentId);
    if (!comment) {
        return fail("评论不存在", 404);
    }
    assertOwnerOrAdmin(access, comment.author_id);

    const deletedComments = await collectCommentDeletionTargets(
        "app_diary_comments",
        commentId,
    );
    for (const deletedComment of deletedComments) {
        await resourceLifecycle.releaseOwnerResources({
            ownerCollection: "app_diary_comments",
            ownerId: deletedComment.id,
        });
        await searchIndex.remove("comment", deletedComment.id);
    }
    await deleteCollectedCommentTargets(
        "app_diary_comments",
        commentId,
        deletedComments,
    );
    const diary = await readOneById("app_diaries", comment.diary_id, {
        fields: ["id", "short_id"],
    });
    await awaitCacheInvalidations(
        invalidateDiaryCommentMutationCaches(comment.diary_id, {
            shortId: diary?.short_id,
        }),
        { label: "comments-diary#delete" },
    );
    return ok({ id: commentId });
}

export async function handleDiaryCommentCollection(
    context: APIContext,
    diaryId: string,
): Promise<Response> {
    if (context.request.method === "GET") {
        return await getDiaryCommentList(context, diaryId);
    }
    if (context.request.method === "POST") {
        return await createDiaryCommentForEntry(context, diaryId);
    }
    return fail("方法不允许", 405);
}

export async function handleDiaryCommentEntity(
    context: APIContext,
    commentId: string,
): Promise<Response> {
    if (context.request.method === "PATCH") {
        return await patchDiaryComment(context, commentId);
    }
    if (context.request.method === "DELETE") {
        return await deleteDiaryComment(context, commentId);
    }
    return fail("方法不允许", 405);
}
