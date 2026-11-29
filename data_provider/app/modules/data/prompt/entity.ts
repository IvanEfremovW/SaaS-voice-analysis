/** One thing the analysis model scores a call by, from 0 to 10. */
export type PromptCategory = {
  id: string;
  promptId: string;
  /** Unique within its prompt, e.g. "Вежливость" */
  name: string;
  /** What the model should look at for this category; '' if not given. */
  description: string;
  /** ISO-8601 */
  createdAt: string;
  updatedAt: string;
};

/** Instructions for the analysis model, written by an admin, with the categories it scores calls by. */
export type Prompt = {
  id: string;
  /** Unique */
  name: string;
  text: string;
  /** New analyses use the default prompt. Once any prompt exists, exactly one of them is the default. */
  isDefault: boolean;
  /**
   * Whether admins can choose it for an analysis; false: a draft, which only the system admin sees and tries.
   * The default prompt is always published.
   */
  isPublished: boolean;
  /** In the order they were added */
  categories: PromptCategory[];
  createdAt: string;
  updatedAt: string;
};

/** One page of prompts (or all of them), with the number of all prompts. */
export type PromptPage = { prompts: Prompt[]; total: number };

export type CategoryInput = {
  name: string;
  description?: string;
};

export type CreatePromptInput = {
  name: string;
  text?: string;
  /** true if not given */
  isPublished?: boolean;
  categories?: CategoryInput[];
};

export type UpdatePromptInput = {
  name?: string;
  text?: string;
  isPublished?: boolean;
  /** Only true: makes this prompt the default one instead of the current one. */
  isDefault?: boolean;
};

export type UpdateCategoryInput = Partial<CategoryInput>;

/** An error with the HTTP status the API answers with. */
export class PromptError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
