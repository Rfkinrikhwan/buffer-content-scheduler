export type ScheduledPostStatus = 'draft' | 'queued' | 'sent_to_buffer' | 'published' | 'failed';
export type ScheduledPostChannel = 'instagram' | 'facebook' | 'tiktok';

export interface ScheduledPost {
  id: string;
  title: string;
  caption: string;
  mediaUrl: string;
  /** Carousel slide URLs (slide 1 = cover / mediaUrl). */
  mediaUrls?: string[];
  mediaType: 'image' | 'video';
  channels: ScheduledPostChannel[];
  scheduledAt: string;
  status: ScheduledPostStatus;
  bufferPostIds: Record<string, string>;
  errorMessage?: string;
  /** Excel calendar code e.g. TIPS-01 */
  contentCode?: string;
  category?: string;
  hook?: string;
  contentFormat?: string;
  cta?: string;
  designPrompt?: string;
  styleGuide?: string;
  createdAt: string;
  updatedAt: string;
}
