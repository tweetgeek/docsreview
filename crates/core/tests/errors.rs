use docsreview_core::{Error, ErrorKind};

#[test]
fn only_the_details_of_internal_errors_are_withheld_from_the_ui() {
    let internal =
        Error::new(ErrorKind::Internal, "Cannot read /home/x/projects.json").into_public();
    assert_eq!(internal.kind, ErrorKind::Internal);
    assert!(!internal.message.is_empty());
    assert!(!internal.message.contains("projects.json"));

    for kind in [
        ErrorKind::Invalid,
        ErrorKind::Forbidden,
        ErrorKind::NotFound,
    ] {
        let public = Error::new(kind, "Cannot read /work/app").into_public();
        assert_eq!(public.kind, kind);
        assert_eq!(public.message, "Cannot read /work/app");
    }
}
