# Workspace scanning

Set DSH_BUDGET_CWD to a trusted local project directory before plugin startup.
Otherwise the host working directory defines the scope. Restart to switch projects.
Use canonical spelling and case. Both POST /context-budget-api/scan-dir and
/dir-tokens "子 目录" deepseek-chat accept relative paths or absolute paths
inside this scope. Blank selects the workspace. Parent segments are rejected.
Direct Node callers select the trusted directory themselves unless they pass
allowedRoot. Never forward untrusted options or use a broad home directory.

| Option | Default | Ceiling |
| --- | ---: | ---: |
| maxFiles (accepted files) | 300 | 1000 |
| maxFileBytes | 524288 | 2097152 |
| maxTotalBytes | 16777216 | 67108864 |
| timeoutMs | 5000 | 30000 |

HTTP accepts these positive integers. Traversal also stops at 10000 entries.
Inspect stopReason and errors before using partial results. Cancellation via
AbortSignal or HTTP disconnect and deadlines are cooperative. Pending OS calls
and estimation may finish first. bytesRead includes rejected content. totalBytes
includes accepted raw bytes including UTF-8 BOM. totalChars counts decoded UTF-16
units without that BOM. skippedFiles covers oversized, binary and invalid UTF-8
files. See skipped for other exclusions. Binary detection is heuristic.
Tokens and costs are local estimates using reference or custom pricing.
No tokenizer, billing or live price service is consulted.

Use a stable, trusted filesystem. The scanner skips symlinks, junctions, files
with multiple hard links and canonical path mismatches. It checks opened file
identity before reading. Node path checks cannot guarantee isolation against
concurrent directory replacement or identify every vendor-specific Windows
reparse tag. Restrict host filesystem permissions for untrusted trees.

## Validation

Run npm test with Node 22+ and rebuild with npm run build using esbuild 0.25.12.
On Windows with Node 24.15.0 all nine tests passed, including file symlink,
junction loop and escape, hard link, UTF-8 and size cases, and packaged plugin
registration with loopback HTTP and command callbacks. The baseline counted
malformed UTF-8 and a NUL after byte 4096. Tests use generated directories
under .cache. No production host or Edge fixture was run.
