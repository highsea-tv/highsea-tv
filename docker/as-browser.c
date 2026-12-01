// SPDX-License-Identifier: AGPL-3.0-only
// as-browser: runs one of a fixed list of programs as highsea-browser, the browser check solver's
// own user (ADR 0071), and does nothing else.
//
// It replaces a copy of setpriv(1) with the same file capabilities, which let any caller take any
// uid, root's included, and so get Docker's default capabilities back on the next execve
// (capabilities(7), "Capabilities and execution of programs by root"). This one takes no user, id
// or option from its arguments: the user is looked up by name, and the program must be one of
// PROGRAMS below, matched exactly and executed by that fixed path.
//
// Installed root:highsea-browser, mode 0705, with cap_setuid,cap_setgid,cap_setpcap+p (Dockerfile):
// the file permitted set only, so execve never fails on a host that drops one of them
// (capabilities(7), "Safety checking for capability-dumb binaries"); this program raises what it
// needs into its effective set itself (capset(2)).
//
// In order:
//   1. the program is one of PROGRAMS, or it exits 126;
//   2. highsea-browser is looked up (getpwnam(3)); a missing user or a uid or gid of 0 is refused;
//   3. the bounding set dropped, cap by cap (prctl(2), PR_CAPBSET_DROP, which needs CAP_SETPCAP in
//      the effective set; a host without it leaves the bounding set, and step 6 makes it
//      irrelevant). Before the switch: a caller running as root (PUID=0) loses its permitted and
//      effective sets at setresuid (capabilities(7), "Effect of user ID changes on
//      capabilities"), and the switch itself needs only the effective set, not the bounding set;
//   4. setgroups(0), setresgid(2) and setresuid(2) to that user, every id, checked after;
//   5. the ambient set cleared (prctl(2), PR_CAP_AMBIENT_CLEAR_ALL), then the permitted, effective
//      and inheritable sets (capset(2));
//   6. PR_SET_NO_NEW_PRIVS (prctl(2)): no later execve can gain a privilege, whatever file
//      capabilities or set-user-ID bits it meets;
//   7. execv(2) of the fixed path, with the caller's arguments after it.
// Any failure exits 126 before the exec, with one line on stderr.
#define _GNU_SOURCE
#include <errno.h>
#include <grp.h>
#include <linux/capability.h>
#include <pwd.h>
#include <stdio.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

#define USER "highsea-browser"

// Xvfb and Chromium (the solver), kill (its stop: kill -KILL -1 as this user), rm (its profile in
// /tmp) and true (the check that the switch works on this host). packages/indexers/src/challenge/browser.ts
static const char *const PROGRAMS[] = {
    "/usr/lib/chromium/chromium",
    "/usr/bin/Xvfb",
    "/bin/kill",
    "/bin/rm",
    "/bin/true",
};

static int fail(const char *what) {
  fprintf(stderr, "as-browser: %s%s%s\n", what, errno ? ": " : "", errno ? strerror(errno) : "");
  return 126;
}

static int capset_all(__u32 permitted, __u32 effective) {
  struct __user_cap_header_struct header = {_LINUX_CAPABILITY_VERSION_3, 0};
  struct __user_cap_data_struct data[2] = {{effective, permitted, 0}, {0, 0, 0}};
  return (int)syscall(SYS_capset, &header, data);
}

int main(int argc, char *argv[]) {
  errno = 0;
  if (argc < 2) return fail("no program given");
  const char *program = NULL;
  for (size_t i = 0; i < sizeof PROGRAMS / sizeof *PROGRAMS; i++)
    if (strcmp(argv[1], PROGRAMS[i]) == 0) program = PROGRAMS[i];
  if (!program) return fail("not a program it runs");

  struct passwd *pw = getpwnam(USER);
  if (!pw) return fail("no " USER " user");
  uid_t uid = pw->pw_uid;
  gid_t gid = pw->pw_gid;
  if (uid == 0 || gid == 0) return fail(USER " is root");

  // the file permitted set, raised into the effective set
  struct __user_cap_header_struct header = {_LINUX_CAPABILITY_VERSION_3, 0};
  struct __user_cap_data_struct data[2] = {{0}};
  if (syscall(SYS_capget, &header, data) != 0) return fail("capget");
  __u32 permitted = data[0].permitted;
  if (capset_all(permitted, permitted) != 0) return fail("capset");

  if (permitted & (1u << CAP_SETPCAP))
    for (int cap = 0; prctl(PR_CAPBSET_READ, cap, 0, 0, 0) >= 0; cap++)
      if (prctl(PR_CAPBSET_DROP, cap, 0, 0, 0) != 0) return fail("dropping the bounding set");

  if (setgroups(0, NULL) != 0) return fail("setgroups");
  if (setresgid(gid, gid, gid) != 0) return fail("setresgid");
  if (setresuid(uid, uid, uid) != 0) return fail("setresuid");
  uid_t ru, eu, su;
  gid_t rg, eg, sg;
  if (getresuid(&ru, &eu, &su) != 0 || ru != uid || eu != uid || su != uid)
    return fail("the uid didn't change");
  if (getresgid(&rg, &eg, &sg) != 0 || rg != gid || eg != gid || sg != gid)
    return fail("the gid didn't change");
  if (getgroups(0, NULL) != 0) return fail("groups are left");

  if (prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_CLEAR_ALL, 0, 0, 0) != 0 && errno != EINVAL)
    return fail("clearing the ambient set");
  errno = 0;
  if (capset_all(0, 0) != 0) return fail("clearing capabilities");

  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0) return fail("no_new_privs");

  argv[1] = (char *)program;
  execv(program, argv + 1);
  return fail("exec");
}
