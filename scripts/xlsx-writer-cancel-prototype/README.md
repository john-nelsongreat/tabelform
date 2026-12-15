# Streaming writer cancellation prototype

This prototype tests whether consumer cancellation is propagated back into
the row-source iterator for both pinned new-workbook candidates.

Each writer receives a one-million-row async generator with a finally marker.
The consumer reads only until row production has begun, cancels the output
ReadableStream, and checks that the source generator's finally block executes
and that the writer stops before exhausting the available rows.

The test is deliberately separate from throughput and package-format tests.
It measures stream cancellation behavior only; it does not add either package
to the Tabelform application and does not authorize production use.
