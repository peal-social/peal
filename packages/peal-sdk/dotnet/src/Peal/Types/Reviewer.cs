using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Who commented on a post, or decided on its approval.
/// </summary>
[Serializable]
public record Reviewer : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// What kind of reviewer this is.
    /// </summary>
    [JsonPropertyName("kind")]
    public required ReviewerKind Kind { get; set; }

    /// <summary>
    /// The id of the review link a visitor came through. Null for other reviewers, and to whoever reads through a review link.
    /// </summary>
    [JsonPropertyName("linkId")]
    public string? LinkId { get; set; }

    /// <summary>
    /// A member's name, or the name a visitor gave. Null for an API key, for a member who is gone, and for a visitor's name once Peal no longer keeps it (24 months).
    /// </summary>
    [JsonPropertyName("name")]
    public string? Name { get; set; }

    /// <summary>
    /// The member's user id. Null for other reviewers, for a member who is gone, and to whoever reads through a review link.
    /// </summary>
    [JsonPropertyName("userId")]
    public string? UserId { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
