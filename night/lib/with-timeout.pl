#!/usr/bin/perl
# with-timeout.pl <seconds> <command> [args...]
#
# Runs the command in its own process group. When the time is up, the whole
# group is stopped, so anything the command started goes with it. Exit code
# 142 means the limit was hit. Standard input and output pass straight through.
use strict;
use warnings;

my $seconds = shift @ARGV;
die "usage: with-timeout.pl <seconds> <command> [args...]\n" unless defined $seconds && $seconds =~ /^\d+$/ && @ARGV;

my $pid = fork();
die "fork failed: $!\n" unless defined $pid;
if ($pid == 0) {
    setpgrp(0, 0);
    exec { $ARGV[0] } @ARGV or exit 127;
}

local $SIG{ALRM} = sub {
    kill 'TERM', -$pid;
    sleep 2;
    kill 'KILL', -$pid;
    waitpid($pid, 0);
    exit 142;
};
alarm $seconds;
waitpid($pid, 0);
my $status = $?;
alarm 0;
kill 'TERM', -$pid;    # anything the command left running in its group
exit(($status & 127) ? 128 + ($status & 127) : $status >> 8);
