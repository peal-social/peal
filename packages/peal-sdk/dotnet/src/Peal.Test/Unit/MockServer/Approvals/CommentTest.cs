using NUnit.Framework;
using Peal;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Approvals;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class CommentTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "text": "x"
            }
            """;

        const string mockResponse = """
            {
              "anchor": {
                "channelId": "channelId",
                "selection": {
                  "located": {
                    "end": 1,
                    "start": 1
                  },
                  "quote": "quote",
                  "start": 1
                }
              },
              "author": {
                "kind": "member",
                "linkId": "linkId",
                "name": "name",
                "userId": "userId"
              },
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "parentId": "parentId",
              "postId": "postId",
              "resolved": {
                "at": "2024-01-15T09:30:00.000Z",
                "by": {
                  "kind": "member",
                  "linkId": "linkId",
                  "name": "name",
                  "userId": "userId"
                }
              },
              "text": "text"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId/comments")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Approvals.CommentAsync(
            new NewComment
            {
                PostId = "postId",
                Anchor = null,
                ParentId = null,
                Text = "x",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "anchor": {
                "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                "selection": {
                  "quote": "winter blend",
                  "start": 8
                }
              },
              "text": "Can we say which days it is on sale?"
            }
            """;

        const string mockResponse = """
            {
              "anchor": {
                "channelId": "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                "selection": {
                  "located": {
                    "end": 20,
                    "start": 8
                  },
                  "quote": "winter blend",
                  "start": 8
                }
              },
              "author": {
                "kind": "member",
                "name": "Robin Clarke",
                "userId": "019a4c1f-2b7c-7d35-9e4f-8a3b5c0d6e29"
              },
              "createdAt": "2026-11-07T16:20:00.000Z",
              "id": "019a4c61-1a2b-7cdf-9d4e-8f3a6b0c7d2e",
              "postId": "019a4c21-5e8f-7b13-9a2c-6d1e3f8b4c07",
              "text": "Can we say which days it is on sale?"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/approvals/postId/comments")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPost()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Approvals.CommentAsync(
            new NewComment
            {
                PostId = "postId",
                Anchor = new NewCommentAnchor
                {
                    ChannelId = "019a4c20-3d1e-7a42-8b6f-2c9d4e7a1b05",
                    Selection = new NewCommentAnchorSelection { Quote = "winter blend", Start = 8 },
                },
                Text = "Can we say which days it is on sale?",
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
