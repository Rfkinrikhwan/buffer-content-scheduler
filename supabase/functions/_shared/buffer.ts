/** Buffer GraphQL client — secrets only via Deno.env (Edge Function). */

const BUFFER_API_URL = (Deno.env.get('BUFFER_API_URL') || 'https://api.buffer.com').replace(/\/$/, '');
const BUFFER_API_KEY = Deno.env.get('BUFFER_API_KEY') || '';
const BUFFER_CHANNEL_ID_INSTAGRAM = Deno.env.get('BUFFER_CHANNEL_ID_INSTAGRAM') || '';
const BUFFER_CHANNEL_ID_FACEBOOK = Deno.env.get('BUFFER_CHANNEL_ID_FACEBOOK') || '';
const BUFFER_CHANNEL_ID_TIKTOK = Deno.env.get('BUFFER_CHANNEL_ID_TIKTOK') || '';

export type BufferChannel = 'instagram' | 'facebook' | 'tiktok';

export function channelIdFor(channel: BufferChannel): string {
  if (channel === 'instagram') return BUFFER_CHANNEL_ID_INSTAGRAM;
  if (channel === 'facebook') return BUFFER_CHANNEL_ID_FACEBOOK;
  if (channel === 'tiktok') return BUFFER_CHANNEL_ID_TIKTOK;
  return '';
}

/** Asset list shared by create and edit (Buffer re-validates media on edit). */
export function buildAssets(
  mediaUrl?: string | null,
  mediaUrls?: string[] | null,
  mediaType?: 'image' | 'video',
): Array<Record<string, unknown>> {
  const assets: Array<Record<string, unknown>> = [];
  if (mediaType === 'video' && mediaUrl) {
    assets.push({ video: { url: mediaUrl } });
  } else {
    const urls = [
      ...(mediaUrl ? [mediaUrl] : []),
      ...((mediaUrls || []).filter(Boolean) as string[]),
    ];
    const seen = new Set<string>();
    for (const url of urls) {
      if (seen.has(url)) continue;
      seen.add(url);
      assets.push({ image: { url } });
    }
  }
  return assets;
}

/**
 * Channel-specific post type metadata. Buffer rejects posts (create AND edit)
 * without it: "posts require a type (post, story, or reel)".
 */
export function buildMetadata(
  channel: BufferChannel,
  mediaType?: 'image' | 'video',
): Record<string, unknown> {
  const type = mediaType === 'video' ? 'reel' : 'post';
  if (channel === 'instagram') {
    return { instagram: { type, shouldShareToFeed: true } };
  }
  // ponytail: TikTok metadata only has isAiGenerated (video) / title (photo); defaults are fine.
  if (channel === 'tiktok') return { tiktok: {} };
  // ponytail: Facebook menolak Reel via Buffer ('unable to process media'), video dikirim sebagai post biasa.
  return { facebook: { type: 'post' } };
}

export function assertBufferConfigured() {
  if (!BUFFER_API_KEY) throw new Error('BUFFER_API_KEY belum di-set di Edge Function secrets.');
  if (!BUFFER_CHANNEL_ID_INSTAGRAM && !BUFFER_CHANNEL_ID_FACEBOOK && !BUFFER_CHANNEL_ID_TIKTOK) {
    throw new Error('Set BUFFER_CHANNEL_ID_INSTAGRAM / _FACEBOOK / _TIKTOK (minimal satu).');
  }
}

type GraphQlResponse<T> = {
  data?: T;
  errors?: Array<{ message?: string }>;
};

async function bufferGraphql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  assertBufferConfigured();
  const res = await fetch(BUFFER_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${BUFFER_API_KEY}`,
    },
    body: JSON.stringify({ query, variables }),
  });

  const text = await res.text();
  let json: GraphQlResponse<T> = {};
  try {
    json = text ? JSON.parse(text) as GraphQlResponse<T> : {};
  } catch {
    throw new Error(`Buffer API non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }

  if (!res.ok) {
    throw new Error(`Buffer HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message || 'GraphQL error').join('; '));
  }
  if (!json.data) throw new Error('Buffer response kosong.');
  return json.data;
}

export async function createScheduledBufferPost(input: {
  channel: BufferChannel;
  caption: string;
  mediaUrl?: string | null;
  /** Extra carousel slides (after mediaUrl). Duplicates are skipped. */
  mediaUrls?: string[] | null;
  mediaType?: 'image' | 'video';
  scheduledAt: string;
}): Promise<{ id: string }> {
  const channelId = channelIdFor(input.channel);
  if (!channelId) throw new Error(`Channel ID Buffer untuk ${input.channel} belum di-set.`);

  const assets = buildAssets(input.mediaUrl, input.mediaUrls, input.mediaType);

  const mutation = `
    mutation CreateScheduledPost($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess {
          post { id }
        }
        ... on MutationError {
          message
        }
      }
    }
  `;

  const data = await bufferGraphql<{
    createPost: { post?: { id: string }; message?: string };
  }>(mutation, {
    input: {
      text: input.caption,
      channelId,
      schedulingType: 'automatic',
      mode: 'customScheduled',
      dueAt: input.scheduledAt,
      ...(assets.length ? { assets } : {}),
      metadata: buildMetadata(input.channel, input.mediaType),
    },
  });

  const payload = data.createPost;
  if (payload?.message) throw new Error(payload.message);
  if (!payload?.post?.id) throw new Error('Buffer tidak mengembalikan post id.');
  return { id: payload.post.id };
}

/**
 * Edit an already-queued Buffer post (caption and/or schedule).
 * Buffer re-validates the whole post on edit, so the current assets and the
 * channel type metadata must be re-sent even though media is unchanged.
 * Mutation name follows the EditPostInput convention (cf. createPost).
 */
export async function editBufferPost(input: {
  channel: BufferChannel;
  bufferPostId: string;
  text: string;
  dueAt: string;
  mediaUrl?: string | null;
  mediaUrls?: string[] | null;
  mediaType?: 'image' | 'video';
}): Promise<void> {
  const mutation = `
    mutation EditBufferPost($input: EditPostInput!) {
      editPost(input: $input) {
        ... on PostActionSuccess {
          post { id }
        }
        ... on MutationError {
          message
        }
      }
    }
  `;

  const data = await bufferGraphql<{
    editPost: { post?: { id: string }; message?: string };
  }>(mutation, {
    input: {
      id: input.bufferPostId,
      text: input.text,
      dueAt: input.dueAt,
      assets: buildAssets(input.mediaUrl, input.mediaUrls, input.mediaType),
      metadata: buildMetadata(input.channel, input.mediaType),
    },
  });

  const payload = data.editPost;
  if (!payload) throw new Error('Buffer response kosong.');
  if (payload?.message) throw new Error(payload.message);
  if (!payload?.post?.id) throw new Error('Buffer tidak mengembalikan post id.');
}

/**
 * Delete a queued Buffer post by id. Uses only __typename so the call does
 * not depend on the exact DeletePostPayload shape; GraphQL errors surfacing
 * in `errors` still throw via bufferGraphql.
 */
export async function deleteBufferPost(bufferPostId: string): Promise<void> {
  const mutation = `
    mutation DeleteBufferPost($input: DeletePostInput!) {
      deletePost(input: $input) {
        __typename
      }
    }
  `;
  await bufferGraphql<unknown>(mutation, { input: { id: bufferPostId } });
}

/**
 * Read a Buffer post's lifecycle status. Returns 'sent' once the network
 * has published it (plus sentAt when available). Transport failures throw
 * so callers can skip quietly; a retrieved 'error' status is data, not a throw.
 */
export async function fetchBufferPostStatus(
  bufferPostId: string,
): Promise<{ status: string; sentAt: string | null }> {
  const query = `
    query BufferPostStatus($input: PostInput!) {
      post(input: $input) {
        status
        sentAt
      }
    }
  `;
  const data = await bufferGraphql<{
    post?: { status?: string; sentAt?: string | null };
  }>(query, { input: { id: bufferPostId } });
  if (!data?.post?.status) throw new Error('Buffer tidak mengembalikan status post.');
  return { status: data.post.status, sentAt: data.post.sentAt ?? null };
}

export async function fetchBufferChannels(organizationId: string) {
  const query = `
    query Channels($organizationId: OrganizationId!) {
      channels(input: { organizationId: $organizationId }) {
        id
        name
        service
      }
    }
  `;
  return bufferGraphql<{
    channels: Array<{ id: string; name: string; service: string }>;
  }>(query, { organizationId });
}
