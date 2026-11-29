// What the backend gives to the pages. The frontend imports these types (types only, never code).

/** One thing the analysis model scores a call by, from 0 to 10. */
export type PromptCategory = {
  id: string;
  name: string;
  /** What the model should look at; '' if not given. */
  description: string;
};

/** Instructions for the analysis model, with the categories it scores calls by. */
export type Prompt = {
  id: string;
  name: string;
  text: string;
  /** New analyses use the default prompt; once any prompt exists, exactly one is the default. */
  isDefault: boolean;
  /** Whether admins can choose it for an analysis; false: a draft only the system admin sees. The default is always published. */
  isPublished: boolean;
  /** In the order they were added */
  categories: PromptCategory[];
  /** ISO-8601 */
  updatedAt: string;
};

/** One page of prompts, and how many there are in all. */
export type PromptPage = { prompts: Prompt[]; total: number };

/** A prompt to choose for an analysis: admins get only the published ones, the system admin the drafts too. */
export type PromptOption = {
  id: string;
  name: string;
  isDefault: boolean;
  isPublished: boolean;
};

export type PromptInput = {
  name?: string;
  text?: string;
  /** false: a draft (data_provider keeps the default prompt published) */
  isPublished?: boolean;
  /** Only true: makes the prompt the default one instead of the current one. */
  isDefault?: boolean;
};

export type CategoryInput = {
  name?: string;
  description?: string;
};
