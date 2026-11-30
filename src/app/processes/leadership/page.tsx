import { Suspense } from "react";
import { PageSkeleton } from "@/components/common/states";
import { LeadershipReview } from "@/features/processes/leadership-review";

export const metadata = { title: "Leadership Review" };

export default function LeadershipReviewPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LeadershipReview />
    </Suspense>
  );
}
