/** A category as it is written, after validation. */
export type CategoryFields = {
  name: string;
  description: string;
};

export type NewPrompt = {
  name: string;
  text: string;
  isDefault: boolean;
  categories: CategoryFields[];
};

/** The fields of a prompt an update changes; the default prompt is changed separately. */
export type PromptChange = {
  name?: string;
  text?: string;
};
