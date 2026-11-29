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
  /** In the order they were added */
  categories: PromptCategory[];
  /** ISO-8601 */
  updatedAt: string;
};

/** One page of prompts, and how many there are in all. */
export type PromptPage = { prompts: Prompt[]; total: number };

export type PromptInput = {
  name?: string;
  text?: string;
  /** Only true: makes the prompt the default one instead of the current one. */
  isDefault?: boolean;
};

export type CategoryInput = {
  name?: string;
  description?: string;
};
