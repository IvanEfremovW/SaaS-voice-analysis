// Answers of data_provider (only the fields the backend uses).

export type ProviderCategory = {
  id: string;
  name: string;
  description: string;
};

export type ProviderPrompt = {
  id: string;
  name: string;
  text: string;
  isDefault: boolean;
  isPublished: boolean;
  categories: ProviderCategory[];
  updatedAt: string;
};
