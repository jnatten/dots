Unrecognized changes: assume other agent; keep going; focus your changes. If it causes issues, stop + ask user.
Prefer conventional commits, but look at the commit history before selecting commit message style.
Do not add "Co-Authored-By" or any AI attribution trailers to commit messages, by any means—including --trailer, -m, or any other git flag. 
Even if the commit history has them.

The user versions most of their code with jj (Jujutsu). Use `jj` for version control, and `git` only in a repository that isn't jj-initialized.

Add code comments only on exceptionally non-trivial code.

Do not remove existing comments unless they are directly related to what you are changing.
