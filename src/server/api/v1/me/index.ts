import type { APIContext } from "astro";

import { fail } from "@/server/api/response";
import { withUserRepositoryContext } from "@/server/repositories/directus/scope";

import { requireAccess } from "../shared/auth";
import type { AppAccess } from "../shared/types";
import {
    handleMyAlbums,
    handleMyAlbumPhotos,
} from "@/server/application/me/albums.service";
import { handleMyArticles } from "@/server/application/me/articles.service";
import {
    handleMyDiaries,
    handleMyDiaryImages,
} from "@/server/application/me/diaries.service";
import {
    handleMyArticleCommentLikes,
    handleMyArticleLikes,
    handleMyDiaryCommentLikes,
    handleMyDiaryLikes,
} from "@/server/application/me/likes.service";
import {
    handleMyPrivacy,
    handleMyPermissions,
} from "@/server/application/me/privacy.service";
import { handleMyProfile } from "@/server/application/me/profile.service";

type SimpleHandler = (
    context: APIContext,
    access: AppAccess,
) => Promise<Response>;

type SegmentsHandler = (
    context: APIContext,
    access: AppAccess,
    segments: string[],
) => Promise<Response>;

const SIMPLE_ROUTES: Record<string, SimpleHandler> = {
    profile: handleMyProfile,
    privacy: handleMyPrivacy,
    permissions: handleMyPermissions,
};

const SEGMENTS_ROUTES: Record<string, SegmentsHandler> = {
    "article-likes": handleMyArticleLikes,
    "diary-likes": handleMyDiaryLikes,
    "article-comment-likes": handleMyArticleCommentLikes,
    "diary-comment-likes": handleMyDiaryCommentLikes,
    articles: handleMyArticles,
};

async function routeMeDiaries(
    context: APIContext,
    access: AppAccess,
    segments: string[],
): Promise<Response> {
    if (segments.length >= 3 && segments[2] === "images") {
        return handleMyDiaryImages(context, access, segments);
    }
    if (segments.length >= 3 && segments[1] === "images") {
        return handleMyDiaryImages(context, access, segments);
    }
    return handleMyDiaries(context, access, segments);
}

async function routeMeAlbums(
    context: APIContext,
    access: AppAccess,
    segments: string[],
): Promise<Response> {
    if (segments.length >= 3 && segments[2] === "photos") {
        return handleMyAlbumPhotos(context, access, segments);
    }
    if (segments.length >= 3 && segments[1] === "photos") {
        return handleMyAlbumPhotos(context, access, segments);
    }
    return handleMyAlbums(context, access, segments);
}

async function dispatchMeRoute(
    context: APIContext,
    access: AppAccess,
    segments: string[],
): Promise<Response> {
    if (segments.length < 1) {
        return fail("未找到接口", 404);
    }

    const root = segments[0];

    const simpleHandler = SIMPLE_ROUTES[root];
    if (simpleHandler) {
        return simpleHandler(context, access);
    }

    const segmentsHandler = SEGMENTS_ROUTES[root];
    if (segmentsHandler) {
        return segmentsHandler(context, access, segments);
    }

    if (root === "diaries") {
        return routeMeDiaries(context, access, segments);
    }

    if (root === "albums") {
        return routeMeAlbums(context, access, segments);
    }

    return fail("未找到接口", 404);
}

export async function handleMe(
    context: APIContext,
    segments: string[],
): Promise<Response> {
    const required = await requireAccess(context);
    if ("response" in required) {
        return required.response;
    }
    const access = required.access;
    return await withUserRepositoryContext(required.accessToken, async () =>
        dispatchMeRoute(context, access, segments),
    );
}
