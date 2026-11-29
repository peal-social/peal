using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record RevokeLinkApprovalsRequest
{
    /// <summary>
    /// The id of the review link.
    /// </summary>
    [JsonIgnore]
    public required string LinkId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
