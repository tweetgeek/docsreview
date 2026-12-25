//! Grouping of changes into signals, without the file system. Waits are on the
//! signals themselves, so that no test depends on the speed of the disk.

use std::{
    sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use docsreview_core::{group_changes, GROUP_LONGEST, GROUP_QUIET};

const PATIENCE: Duration = Duration::from_secs(10);

struct Grouping {
    changes: Sender<()>,
    /// The time of each signal.
    signals: Receiver<Instant>,
    running: JoinHandle<()>,
}

impl Grouping {
    fn start(quiet: Duration, longest: Duration) -> Self {
        let (changes, events) = channel();
        let (signal, signals) = channel();
        let running = thread::spawn(move || {
            group_changes(events, quiet, longest, move || {
                let _ = signal.send(Instant::now());
            });
        });
        Self {
            changes,
            signals,
            running,
        }
    }

    fn change(&self) {
        // A grouping that has stopped shows as a missing signal.
        let _ = self.changes.send(());
    }

    fn signal(&self) -> Instant {
        self.signals.recv_timeout(PATIENCE).expect("a signal")
    }

    fn assert_no_signal_for(&self, time: Duration) {
        assert_eq!(
            self.signals.recv_timeout(time),
            Err(RecvTimeoutError::Timeout)
        );
    }
}

/// The other tests pass their own durations; a watch uses these.
#[test]
fn a_watch_groups_by_100_ms_of_silence_and_at_most_one_second() {
    assert_eq!(GROUP_QUIET, Duration::from_millis(100));
    assert_eq!(GROUP_LONGEST, Duration::from_secs(1));
}

#[test]
fn a_burst_gives_one_signal_after_its_last_change() {
    let quiet = Duration::from_millis(500);
    let grouping = Grouping::start(quiet, Duration::from_secs(30));

    for _ in 0..49 {
        grouping.change();
    }
    let last = Instant::now();
    grouping.change();

    assert!(grouping.signal() - last >= quiet);
    grouping.assert_no_signal_for(quiet * 2);
}

#[test]
fn continuous_changes_give_signals_before_they_end() {
    let longest = Duration::from_secs(1);
    let grouping = Grouping::start(Duration::from_millis(500), longest);
    let start = Instant::now();
    let mut signals = Vec::new();

    // A change every 10 ms: there is never a pause as long as `quiet`.
    while signals.len() < 3 {
        assert!(
            start.elapsed() < PATIENCE,
            "signals so far: {}",
            signals.len()
        );
        grouping.change();
        match grouping.signals.recv_timeout(Duration::from_millis(10)) {
            Ok(at) => signals.push(at),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => panic!("the grouping has stopped"),
        }
    }

    let mut previous = start;
    for at in signals {
        let waited = at - previous;
        assert!(waited >= longest, "too early: {waited:?}");
        assert!(waited < longest * 2, "too late: {waited:?}");
        previous = at;
    }
}

#[test]
fn changes_after_a_pause_give_another_signal() {
    let quiet = Duration::from_millis(100);
    let grouping = Grouping::start(quiet, Duration::from_secs(30));

    grouping.change();
    grouping.signal();
    grouping.assert_no_signal_for(quiet * 3);
    grouping.change();
    grouping.signal();
    grouping.assert_no_signal_for(quiet * 3);
}

#[test]
fn an_open_group_is_dropped_when_the_watch_ends() {
    let grouping = Grouping::start(Duration::from_secs(30), Duration::from_secs(60));
    grouping.change();
    let Grouping {
        changes,
        signals,
        running,
    } = grouping;

    drop(changes);

    // The grouping returns at once and lets go of the callback without calling it.
    assert_eq!(
        signals.recv_timeout(PATIENCE),
        Err(RecvTimeoutError::Disconnected)
    );
    running.join().expect("the grouping ends without a failure");
}
