/** A category as it is written, after validation. */
export type CategoryFields = {
  name: string;
  description: string;
};

export type NewPrompt = {
  name: string;
  text: string;
  isDefault: boolean;
  isPublished: boolean;
  categories: CategoryFields[];
};

/** The fields of a prompt an update changes; the default prompt is changed separately. */
export type PromptChange = {
  name?: string;
  text?: string;
  isPublished?: boolean;
};

/** Which prompts a list gives: all, or only the published ones (or only the drafts). */
export type PromptFilter = { published?: boolean };
