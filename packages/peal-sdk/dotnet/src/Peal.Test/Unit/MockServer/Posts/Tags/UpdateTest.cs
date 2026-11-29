using NUnit.Framework;
using Peal;
using Peal.Posts;
using Peal.Test.Unit.MockServer;
using Peal.Test.Utils;

namespace Peal.Test.Unit.MockServer.Posts.Tags;

[TestFixture]
[Parallelizable(ParallelScope.Self)]
public class UpdateTest : BaseMockServerTest
{
    [NUnit.Framework.Test]
    public async Task MockServerTest_1()
    {
        const string requestJson = """
            {
              "colour": "gray",
              "name": "x"
            }
            """;

        const string mockResponse = """
            {
              "colour": "gray",
              "createdAt": "2024-01-15T09:30:00.000Z",
              "id": "id",
              "name": "name"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/tags/tagId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.Tags.UpdateAsync(
            new UpdateTagsRequest
            {
                TagId = "tagId",
                Body = new TagDetails { Colour = TagColour.Gray, Name = "x" },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }

    [NUnit.Framework.Test]
    public async Task MockServerTest_2()
    {
        const string requestJson = """
            {
              "colour": "teal",
              "name": "Product launch"
            }
            """;

        const string mockResponse = """
            {
              "colour": "teal",
              "createdAt": "2026-11-02T09:15:00.000Z",
              "id": "019a4c1e-7b2d-7e31-9c4f-5d8a2b6e1f03",
              "name": "Product launch"
            }
            """;

        Server
            .Given(
                WireMock
                    .RequestBuilders.Request.Create()
                    .WithPath("/api/v1/posts/tags/tagId")
                    .WithHeader("Content-Type", "application/json")
                    .UsingPatch()
                    .WithBodyAsJson(requestJson)
            )
            .RespondWith(
                WireMock
                    .ResponseBuilders.Response.Create()
                    .WithStatusCode(200)
                    .WithBody(mockResponse)
            );

        var response = await Client.Posts.Tags.UpdateAsync(
            new UpdateTagsRequest
            {
                TagId = "tagId",
                Body = new TagDetails { Colour = TagColour.Teal, Name = "Product launch" },
            }
        );
        JsonAssert.AreEqual(response, mockResponse);
    }
}
