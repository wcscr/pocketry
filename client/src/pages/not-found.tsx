import { AlertCircle, Box, ScanLine } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export default function NotFound(): JSX.Element {
  return (
    <main className="flex h-full w-full items-center justify-center bg-background p-4 text-foreground">
      <Card className="w-full max-w-md">
        <CardContent className="space-y-4 pt-6">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-6 w-6 shrink-0 text-muted-foreground" aria-hidden="true" />
            <h1 className="text-xl font-semibold">Page not found</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            That link does not match a Pocketry workspace or guide. Continue in Trace to outline a photo, or open Bin to design a storage bin.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button asChild className="min-h-11">
              <Link href="/">
                <ScanLine className="mr-2 h-4 w-4" aria-hidden="true" />
                Open Trace
              </Link>
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <Link href="/bin">
                <Box className="mr-2 h-4 w-4" aria-hidden="true" />
                Open Bin
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
