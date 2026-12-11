#!/usr/bin/perl
# Writes the notices for the Rust standard library, which every Rust
# binary contains and no crate list names, to standard output.
#
#   perl rust-std.pl <sysroot> <target>
#
# deploy/Dockerfile.denoise runs it. The toolchain ships its own
# statement of them as HTML (share/doc/rust/COPYRIGHT-library.html), for
# every platform at once. This prints, as plain text, the part about the
# library's own source and the part for each outside crate the library
# is built from for <target>: the crates whose compiled files are in the
# sysroot for it. Tags are dropped and character references decoded;
# the words are the toolchain's own.
#
# It fails when the toolchain has no such document, or when a crate in
# the sysroot is neither named in it nor known here as part of the
# library's own source, so that a new toolchain cannot leave this part
# out without anyone seeing.
use strict;
use warnings;

my ($sysroot, $target) = @ARGV;
die "usage: rust-std.pl <sysroot> <target>\n" unless $sysroot && $target;
my $doc = "$sysroot/share/doc/rust";
my $html = "$doc/COPYRIGHT-library.html";

# The crates that are the library's own source (library/ in the Rust
# repository). The document covers them in its "In-tree files" part.
my %in_tree = map { $_ => 1 } qw(
  alloc compiler_builtins core panic_abort panic_unwind proc_macro
  profiler_builtins rustc_std_workspace_alloc rustc_std_workspace_core
  rustc_std_workspace_std std std_detect sysroot test unwind
);

# What the library is built from for this target.
my $libs = "$sysroot/lib/rustlib/$target/lib";
opendir(my $dir, $libs) or die "rust-std: no standard library for $target at $libs\n";
my %linked;
for my $file (readdir $dir) {
  $linked{$1} = 1 if $file =~ /^lib(.+)-[0-9a-f]+\.rlib$/;
}
closedir $dir;
die "rust-std: no compiled crates in $libs\n" unless %linked;

open(my $in, '<', $html)
  or die "rust-std: the toolchain has no $html; the notices for the standard library cannot be written\n";
my $text = do { local $/; <$in> };
close $in;

sub plain {
  my ($s) = @_;
  # A file name over the text that was in the file.
  $s =~ s{<summary><code>(.*?)</code></summary>}{$1:}g;
  $s =~ s{<[^>]+>}{}g;
  # The document is UTF-8 and is handled here as bytes.
  $s =~ s{&#(\d+);}{my $c = chr($1); utf8::encode($c); $c}ge;
  $s =~ s{&lt;}{<}g; $s =~ s{&gt;}{>}g; $s =~ s{&quot;}{"}g; $s =~ s{&amp;}{&}g;
  # The whole-of-Rust document's own note on each crate, which says No
  # for the very crates it is consulted for here.
  $s =~ s{^\s*In libstd:.*\n}{}mg;
  $s =~ s{[ \t]+$}{}mg;
  # The markup's indentation of its own lines, not of the licence texts
  # (those start at the margin inside <pre>).
  $s =~ s{^ {4,}(URL|Authors|License|Notices|File/Directory|Copyright|Exceptions):}{$1:}mg;
  $s =~ s{^ {4,}(\S+:)$}{$1}mg;
  $s =~ s{\n{3,}}{\n\n}g;
  $s =~ s{^\s+|\s+$}{}g;
  return $s;
}

my ($head, $crates) = $text =~ m{<h2 id="longer-version">.*?</h2>(.*?)<h2 id="out-of-tree-dependencies">.*?</h2>(.*)</body>}s
  or die "rust-std: $html is not laid out as expected\n";
$head =~ s{<h2[^>]*>(.*?)</h2>}{\n$1\n}g;

my $rule = '-' x 80;
print "\n", '=' x 80, "\nThe Rust standard library\n", '=' x 80, "\n\n";
print "The binary also contains Rust's standard library, and the crates that library\n";
print "is built from for WebAssembly. What follows is the Rust toolchain's own\n";
print "statement of their copyright and licences, as plain text.\n\n";
print "$rule\n", plain($head), "\n\n";

# The texts of the licences the library's own source is under.
my %ids;
while ($head =~ m{<b>License:</b>\s*([^<]+)}g) {
  $ids{$_} = 1 for grep { !/^(OR|AND|WITH)$/ } split /[\s()]+/, $1;
}
for my $id (sort keys %ids) {
  next if $id eq '';
  open(my $lic, '<', "$doc/licenses/$id.txt")
    or die "rust-std: the toolchain has no text for $id ($doc/licenses/$id.txt)\n";
  my $body = do { local $/; <$lic> };
  close $lic;
  $body =~ s{\r\n}{\n}g; $body =~ s{^\s+|\s+$}{}g;
  print "$rule\n$id, as the Rust toolchain gives it:\n\n$body\n\n";
}

my %seen;
sub sections {
  my ($crates, $wanted) = @_;
  for my $section (split /(?=<h3>)/, $crates) {
    my ($name) = $section =~ m{<h3>\S+\s+(\S+)-\d[^-<]*</h3>} or next;
    (my $crate = $name) =~ tr/-/_/;
    next unless $wanted->{$crate};
    $seen{$crate} = 1;
    $section =~ s{<h3>\S+\s+(.*?)</h3>}{$1};
    # A document that goes on after its last crate.
    $section =~ s{</body>.*}{}s;
    print "$rule\n", plain($section), "\n\n";
  }
}
sections($crates, \%linked);

# The library's document leaves out a few crates the library is built
# from (the ones that read a backtrace's symbols). The toolchain's
# document for the whole of Rust has them. Where either names a crate at
# more than one version, every one is printed: nothing here says which
# the library took.
my %missing = map { $_ => 1 } grep { !$seen{$_} && !$in_tree{$_} } keys %linked;
if (%missing) {
  open(my $all, '<', "$doc/COPYRIGHT.html")
    or die "rust-std: the toolchain has no $doc/COPYRIGHT.html\n";
  my $whole = do { local $/; <$all> };
  close $all;
  sections($whole, \%missing);
}

my @unknown = grep { !$seen{$_} && !$in_tree{$_} } sort keys %linked;
die "rust-std: the standard library for $target is built from crates the toolchain's copyright documents do not name: @unknown\n"
  if @unknown;
