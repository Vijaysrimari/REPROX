// Both manifest scripts run at document_start. Pair before site scripts execute,
// then detach the rendezvous node so later page listeners cannot observe control messages.
export function pairWorlds(): Comment {
  const marker = "reprobox:document-start:v1";
  const first = Array.from(document.childNodes).find(
    (node) => node.nodeType === Node.COMMENT_NODE && node.nodeValue === marker,
  );
  if (first) {
    first.parentNode?.removeChild(first);
    return first as Comment;
  }
  const node = document.createComment(marker);
  document.insertBefore(node, document.firstChild);
  setTimeout(() => node.remove(), 1500);
  return node;
}
