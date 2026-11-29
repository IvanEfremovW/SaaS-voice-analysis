/** Whether admins can choose the prompt for an analysis: "опубликован", or "черновик" that only the system admin sees. */
export function PublishedBadge({ prompt }: { prompt: { isPublished: boolean } }) {
  return prompt.isPublished ? (
    <span className="badge published">опубликован</span>
  ) : (
    <span className="badge draft">черновик</span>
  );
}
