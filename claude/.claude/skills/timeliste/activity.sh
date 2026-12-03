#!/usr/bin/env bash
# Usage: activity.sh FROM TO   (YYYY-MM-DD, both inclusive, local time Europe/Oslo)
set -euo pipefail

FROM=${1:?FROM date (YYYY-MM-DD)}
TO=${2:?TO date (YYYY-MM-DD)}
export TZ=Europe/Oslo

REPOS=(NDLANO/ndla NDLANO/deploy NDLANO/Issues)
LOCAL_REPOS=("$HOME/dev/ndla/ndla" "$HOME/dev/ndla/deploy")
PROJECTS_PREFIX=$(printf '%s' "$HOME/dev/ndla/" | tr '/' '-')

LOGIN=$(gh api user --jq .login)
REPO_Q=$(printf 'repo:%s ' "${REPOS[@]}")
SINCE=$(date -j -v-1d -f %Y-%m-%d "$FROM" +%Y-%m-%d)

QUERY='
query($q: String!, $cursor: String, $login: String!) {
  search(query: $q, type: ISSUE, first: 50, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes {
      __typename
      ... on PullRequest {
        number title repository { name } author { login } createdAt mergedAt
        commits(last: 100) { nodes { commit { authoredDate messageHeadline authors(first: 3) { nodes { user { login } } } } } }
        reviews(first: 50, author: $login) { nodes { submittedAt state } }
        comments(last: 50) { nodes { author { login } createdAt } }
      }
      ... on Issue {
        number title repository { name } author { login } createdAt
        comments(last: 50) { nodes { author { login } createdAt } }
      }
    }
  }
}'

fetch() {
  local q=$1 cursor=""
  while :; do
    local args=(-f query="$QUERY" -f q="$q" -f login="$LOGIN")
    [ -n "$cursor" ] && args+=(-f cursor="$cursor")
    local page
    page=$(gh api graphql "${args[@]}")
    jq -c '.data.search.nodes[]' <<<"$page"
    [ "$(jq -r '.data.search.pageInfo.hasNextPage' <<<"$page")" = true ] || break
    cursor=$(jq -r '.data.search.pageInfo.endCursor' <<<"$page")
  done
}

echo "# GitHub-aktivitet for $LOGIN, $FROM – $TO (lokal tid)"
{
  fetch "$REPO_Q involves:$LOGIN updated:>=$SINCE"
  fetch "$REPO_Q is:pr reviewed-by:$LOGIN updated:>=$SINCE"
} | jq -rs --arg me "$LOGIN" --arg from "$FROM" --arg to "$TO" '
  def lt: fromdateiso8601 | localtime | strftime("%Y-%m-%d %H:%M");
  unique_by(.repository.name + "#" + (.number|tostring))
  | map(. as $n
      | ($n.repository.name + "#" + ($n.number|tostring)) as $key
      | ($n.author.login == $me) as $mine
      | [ (if $mine then {t: ($n.createdAt|lt), k: "opprettet"} else empty end),
          (if $mine and $n.mergedAt then {t: ($n.mergedAt|lt), k: "merget"} else empty end),
          ($n.commits.nodes[]? | .commit
             | select([.authors.nodes[].user.login?] | index($me))
             | {t: (.authoredDate|lt), k: "commit", d: .messageHeadline}),
          ($n.reviews.nodes[]? | {t: (.submittedAt|lt), k: ("review " + (.state|ascii_downcase))}),
          ($n.comments.nodes[]? | select(.author.login == $me) | {t: (.createdAt|lt), k: "kommentar"})
        ][]
      | . + {key: $key, title: $n.title, mine: $mine})
  | flatten
  | map(select(.t[0:10] >= $from and .t[0:10] <= $to))
  | group_by(.t[0:10])[]
  | "\n## \(.[0].t[0:10])",
    (group_by(.key)[] | sort_by(.t)
      | "- \(.[0].key) \(if .[0].mine then "[egen]" else "[andres]" end) \(.[0].title)",
        (.[] | "    \(.t[11:16]) \(.k)\(if .d then ": " + .d else "" end)"))
'

echo
echo "# Arbeidstid i lokale jj-repoer (første–siste operasjon, antall)"
for r in "${LOCAL_REPOS[@]}"; do
  [ -d "$r/.jj" ] || continue
  echo "## $(basename "$r")"
  jj --ignore-working-copy -R "$r" op log --no-graph \
    -T 'self.time().start().format("%Y-%m-%d %H:%M") ++ "\n"' 2>/dev/null |
    awk -v f="$FROM" -v t="$TO" '$1>=f && $1<=t {d=$1; h=$2; if(!(d in a)||h<a[d])a[d]=h; if(!(d in b)||h>b[d])b[d]=h; c[d]++}
      END {for (d in c) print d, a[d] "–" b[d], c[d]}' | sort
done

echo
echo "# Lokale endringer som ikke er i trunk"
for r in "${LOCAL_REPOS[@]}"; do
  [ -d "$r/.jj" ] || continue
  echo "## $(basename "$r")"
  jj --ignore-working-copy -R "$r" log --no-graph \
    -r "mine() & author_date(after:\"$FROM 00:00\") & author_date(before:\"$TO 23:59\") & ~::trunk() & ~empty()" \
    -T 'author.timestamp().local().format("%Y-%m-%d %H:%M") ++ "  " ++ bookmarks ++ " " ++ description.first_line() ++ "\n"' 2>/dev/null | sort
done

echo
echo "# Claude Code-forespørsler i NDLA-repoene (lokal tid)"
find "$HOME/.claude/projects" -maxdepth 2 -path "*/${PROJECTS_PREFIX}*" -name '*.jsonl' -newermt "$SINCE" 2>/dev/null |
  while read -r f; do
    ws=$(basename "$(dirname "$f")" | sed "s/^${PROJECTS_PREFIX}//; s/--claude-worktrees-/:/")
    jq -r --arg ws "$ws" '
      select(.type == "user" and (.message.content | type == "string"))
      | select(.message.content | test("^(<|This session is being continued|## Context Usage|The user named|The session title|Another Claude|\\[Image)") | not)
      | "\(.timestamp | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601 | localtime | strftime("%Y-%m-%d %H:%M"))\t\($ws)\t\(.message.content[0:110] | gsub("[\n\t]"; " "))"' "$f" 2>/dev/null
  done |
  awk -F'\t' -v f="$FROM" -v t="$TO" 'substr($1,1,10)>=f && substr($1,1,10)<=t' | sort -u |
  awk -F'\t' '{d=substr($1,1,10); if (d!=last) {print "\n## " d; last=d} print substr($1,12,5) "  [" $2 "] " $3}'
